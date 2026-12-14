import type { Context } from 'hono';

import type { AppEnv } from './types';

import { createMiddleware } from 'hono/factory';

import { jsonError } from './errors';

export const HOST_SESSION_COOKIE = '__Host-nav_session';
export const LEGACY_SESSION_COOKIE = 'nav_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const AUTH_LOCKOUT_TTL_SECONDS = 60;
const MAX_LOCAL_LOCKOUTS = 2048;
const SESSION_PAYLOAD_PATTERN = /^v1\.(\d+)$/;

const localAuthLockouts = new Map<string, number>();

export type SessionSecretSource = Pick<AppEnv['Bindings'], 'ADMIN_PASSWORD' | 'SESSION_SECRET'>;

export function getAdminPassword(
  env: Pick<AppEnv['Bindings'], 'ADMIN_PASSWORD'>,
): string | undefined {
  return typeof env.ADMIN_PASSWORD === 'string' && env.ADMIN_PASSWORD.length > 0
    ? env.ADMIN_PASSWORD
    : undefined;
}

export async function timingSafeEqual(left: string, right: string) {
  if (!left || !right) return false;
  const encoder = new TextEncoder();
  const [leftHash, rightHash] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(left)),
    crypto.subtle.digest('SHA-256', encoder.encode(right)),
  ]);
  const leftBytes = new Uint8Array(leftHash);
  const rightBytes = new Uint8Array(rightHash);
  let diff = 0;

  for (let index = 0; index < leftBytes.length; index += 1) {
    diff |= leftBytes[index] ^ rightBytes[index];
  }

  return diff === 0;
}

function bearerToken(header: string | undefined) {
  if (!header) return undefined;
  const match = header.match(/^Bearer(?:\s+(.*))?$/i);
  return match ? (match[1] ?? '') : undefined;
}

export function sessionSecret(env: SessionSecretSource): string | undefined {
  if (typeof env.SESSION_SECRET === 'string' && env.SESSION_SECRET.length > 0) {
    return env.SESSION_SECRET;
  }
  return getAdminPassword(env);
}

function cookieValue(header: string | undefined, name: string) {
  if (!header) {
    return undefined;
  }

  for (const part of header.split(';')) {
    const [rawName, ...rest] = part.trim().split('=');
    if (rawName === name) {
      return rest.join('=');
    }
  }

  return undefined;
}

function toBase64Url(bytes: ArrayBuffer | Uint8Array) {
  const buffer = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (const byte of buffer) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

const hmacKeyCache = new Map<string, Promise<CryptoKey>>();

async function getHmacKey(secret: string): Promise<CryptoKey> {
  let cached = hmacKeyCache.get(secret);
  if (!cached) {
    if (hmacKeyCache.size >= 8) hmacKeyCache.clear();
    cached = crypto.subtle
      .importKey(
        'raw',
        new TextEncoder().encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      )
      .catch((error) => {
        hmacKeyCache.delete(secret);
        throw error;
      });
    hmacKeyCache.set(secret, cached);
  }
  return cached;
}

async function hmacSign(secret: string, payload: string, byteLength?: number) {
  const key = await getHmacKey(secret);
  const raw = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const slice = byteLength ? new Uint8Array(raw, 0, byteLength) : new Uint8Array(raw);
  return toBase64Url(slice);
}

/** 按用途域隔离的 HMAC-SHA256 签名，供图标代理等内部端点复用会话密钥缓存。 */
export async function hmacSignWithPurpose(
  env: SessionSecretSource,
  purpose: string,
  payload: string,
  byteLength?: number,
): Promise<string | null> {
  const secret = sessionSecret(env);
  if (!secret) return null;
  return hmacSign(`${purpose}:${secret}`, payload, byteLength);
}

export async function createSessionToken(env: AppEnv['Bindings']) {
  const secret = sessionSecret(env);
  if (!secret) throw new Error('Missing session secret configuration');
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  const payload = `v1.${expiresAt}`;
  const signature = await hmacSign(secret, payload);
  return `${payload}.${signature}`;
}

async function verifySessionToken(env: AppEnv['Bindings'], token: string) {
  if (!getAdminPassword(env)) return false;
  const secret = sessionSecret(env);
  if (!secret) return false;

  const lastDot = token.lastIndexOf('.');
  if (lastDot <= 0) {
    return false;
  }

  const payload = token.slice(0, lastDot);
  const signature = token.slice(lastDot + 1);
  const payloadMatch = payload.match(SESSION_PAYLOAD_PATTERN);
  if (!payloadMatch || !signature) {
    return false;
  }

  const expected = await hmacSign(secret, payload);
  if (signature.length !== expected.length || !(await timingSafeEqual(signature, expected))) {
    return false;
  }

  const expiresAt = Number(payloadMatch[1]);
  return Number.isSafeInteger(expiresAt) && expiresAt > Math.floor(Date.now() / 1000);
}

export function sessionCookie(token: string, secure: boolean) {
  const cookieName = secure ? HOST_SESSION_COOKIE : LEGACY_SESSION_COOKIE;
  const parts = [
    `${cookieName}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearSessionCookies(secure: boolean): string[] {
  const clear = (name: string, withSecure: boolean) => {
    const parts = [`${name}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
    if (withSecure) parts.push('Secure');
    return parts.join('; ');
  };
  return secure
    ? [clear(HOST_SESSION_COOKIE, true), clear(LEGACY_SESSION_COOKIE, true)]
    : [clear(LEGACY_SESSION_COOKIE, false)];
}

export function isSecureRequest(url: string) {
  return new URL(url).protocol === 'https:';
}

function authClientKey(c: Context<AppEnv>): string {
  const host = new URL(c.req.url).hostname;
  const client = c.req.header('CF-Connecting-IP') ?? 'local';
  return `auth:${host}:${client}`;
}

function lockoutCacheRequest(key: string): Request {
  return new Request(`https://auth-lockout.internal/${encodeURIComponent(key)}`);
}

async function isAuthLocked(c: Context<AppEnv>): Promise<boolean> {
  const key = authClientKey(c);
  const now = Date.now();
  const localUntil = localAuthLockouts.get(key);
  if (localUntil !== undefined) {
    if (localUntil > now) return true;
    localAuthLockouts.delete(key);
  }
  const edgeCache = typeof caches !== 'undefined' ? caches.default : undefined;
  if (!edgeCache) return false;
  try {
    const matched = await edgeCache.match(lockoutCacheRequest(key));
    if (!matched) return false;
    const until = Number(await matched.text());
    if (Number.isFinite(until) && until > now) {
      localAuthLockouts.set(key, until);
      return true;
    }
  } catch {
    /* ignore cache lookup failures */
  }
  return false;
}

async function recordAuthLockout(c: Context<AppEnv>): Promise<void> {
  const key = authClientKey(c);
  const until = Date.now() + AUTH_LOCKOUT_TTL_SECONDS * 1000;
  if (localAuthLockouts.size >= MAX_LOCAL_LOCKOUTS) {
    const firstKey = localAuthLockouts.keys().next().value;
    if (firstKey !== undefined) localAuthLockouts.delete(firstKey);
  }
  localAuthLockouts.set(key, until);
  const edgeCache = typeof caches !== 'undefined' ? caches.default : undefined;
  if (!edgeCache) return;
  try {
    const putPromise = edgeCache.put(
      lockoutCacheRequest(key),
      new Response(String(until), {
        headers: { 'Cache-Control': `public, max-age=${AUTH_LOCKOUT_TTL_SECONDS}` },
      }),
    );
    try {
      c.executionCtx.waitUntil(putPromise);
    } catch {
      await putPromise;
    }
  } catch {
    /* ignore cache write failures */
  }
}

/** 测试辅助：清理当前 isolate 的认证锁定表。 */
export function resetAuthLockoutsForTest() {
  localAuthLockouts.clear();
}

function rateLimitResponse(c: Context<AppEnv>): Response {
  c.header('Retry-After', String(AUTH_LOCKOUT_TTL_SECONDS));
  return jsonError(c, 429, 'rate_limited', '尝试过于频繁，请一分钟后重试');
}

/** Login and invalid Bearer attempts share the same per-site, per-client budget. */
export async function limitAuthAttempts(c: Context<AppEnv>): Promise<Response | undefined> {
  const key = authClientKey(c);
  const { success } = await c.env.AUTH_RATE_LIMITER.limit({ key });
  if (!success) {
    await recordAuthLockout(c);
    return rateLimitResponse(c);
  }
}

export const authContext = createMiddleware<AppEnv>(async (c, next) => {
  c.set('authed', false);
  c.set('authMethod', 'none');

  const token = bearerToken(c.req.header('Authorization'));
  if (token !== undefined) {
    const adminPassword = getAdminPassword(c.env);
    if (!adminPassword) {
      console.error({ event: 'auth-misconfigured', requestId: c.get('requestId') });
      return jsonError(c, 500, 'internal_error', 'Authentication is not configured');
    }
    if (await isAuthLocked(c)) {
      return rateLimitResponse(c);
    }
    if (!(await timingSafeEqual(token, adminPassword))) {
      const limited = await limitAuthAttempts(c);
      if (limited) return limited;
      return jsonError(c, 401, 'unauthorized', 'Invalid bearer token');
    }
    c.set('authed', true);
    c.set('authMethod', 'bearer');
    c.header('X-Nav-Authenticated', 'true');
    await next();
    return;
  }

  const cookieHeader = c.req.header('Cookie');
  const cookieToken =
    cookieValue(cookieHeader, HOST_SESSION_COOKIE) ??
    cookieValue(cookieHeader, LEGACY_SESSION_COOKIE);
  if (cookieToken && (await verifySessionToken(c.env, cookieToken))) {
    c.set('authed', true);
    c.set('authMethod', 'cookie');
  }

  c.header('X-Nav-Authenticated', String(c.get('authed')));
  await next();
});

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get('authed')) {
    return jsonError(c, 401, 'unauthorized', 'Authentication required');
  }

  await next();
});
