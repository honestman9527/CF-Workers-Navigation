import type { Context } from 'hono';

import type { AppEnv } from './types';

import { and, eq, gt, lt } from 'drizzle-orm';
import { createMiddleware } from 'hono/factory';
import { sign, verify } from 'hono/jwt';

import { getDb } from './db';
import { jsonError } from './errors';
import { authSessions } from './schema';

export const HOST_SESSION_COOKIE = '__Host-nav_session';
export const LEGACY_SESSION_COOKIE = 'nav_session';
const SESSION_MAX_TTL_SECONDS = 60 * 60 * 24 * 30;
const AUTH_SESSION_CACHE_TTL_MS = 30_000;
const SESSION_CACHE_CAPACITY = 2048;
const AUTH_LOCKOUT_TTL_SECONDS = 60;
const MAX_LOCAL_LOCKOUTS = 2048;

const localAuthLockouts = new Map<string, number>();
const sessionCache = new Map<string, { until: number; expiresAt: number }>();
let sessionCacheEpoch = 0;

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

async function hashSessionToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function cacheSession(id: string, expiresAt: number) {
  if (sessionCache.size >= SESSION_CACHE_CAPACITY) {
    const oldest = sessionCache.keys().next().value;
    if (oldest !== undefined) sessionCache.delete(oldest);
  }
  sessionCache.set(id, { until: Date.now() + AUTH_SESSION_CACHE_TTL_MS, expiresAt });
}

export async function createSession(
  env: AppEnv['Bindings'],
  options: { rememberDays?: 7 | 30; userAgent?: string },
) {
  const secret = sessionSecret(env);
  if (!secret) throw new Error('Missing session secret configuration');
  const now = Math.floor(Date.now() / 1000);
  const persistent = options.rememberDays !== undefined;
  const ttlSeconds = (options.rememberDays ?? 7) * 24 * 60 * 60;
  const expiresAt = now + Math.min(ttlSeconds, SESSION_MAX_TTL_SECONDS);
  const id = crypto.randomUUID();
  const token = await sign({ sub: id, jti: id, exp: expiresAt, iat: now }, secret, 'HS256');
  const db = getDb(env);
  await db.batch([
    db.delete(authSessions).where(lt(authSessions.expiresAt, now)),
    db.insert(authSessions).values({
      id,
      tokenHash: await hashSessionToken(token),
      userAgent: options.userAgent?.slice(0, 512) ?? null,
      createdAt: now,
      expiresAt,
      persistent,
    }),
  ]);
  cacheSession(id, expiresAt);
  return { token, id, persistent, ttlSeconds };
}

async function verifySessionToken(env: AppEnv['Bindings'], token: string): Promise<string | null> {
  if (!getAdminPassword(env)) return null;
  const secret = sessionSecret(env);
  if (!secret) return null;
  let payload;
  try {
    payload = await verify(token, secret, 'HS256');
  } catch {
    return null;
  }
  const id = typeof payload.sub === 'string' ? payload.sub : '';
  const expiresAt = typeof payload.exp === 'number' ? payload.exp : 0;
  const now = Math.floor(Date.now() / 1000);
  if (!id || payload.jti !== id || expiresAt <= now) return null;
  const cached = sessionCache.get(id);
  if (cached && cached.until > Date.now() && cached.expiresAt > now) return id;
  const epoch = sessionCacheEpoch;
  const rows = await getDb(env)
    .select({
      id: authSessions.id,
      tokenHash: authSessions.tokenHash,
      expiresAt: authSessions.expiresAt,
    })
    .from(authSessions)
    .where(and(eq(authSessions.id, id), gt(authSessions.expiresAt, now)))
    .limit(1);
  const row = rows[0];
  if (!row || row.expiresAt !== expiresAt || row.tokenHash !== (await hashSessionToken(token)))
    return null;
  if (epoch !== sessionCacheEpoch) return null;
  cacheSession(id, expiresAt);
  return id;
}

export function sessionCookie(
  token: string,
  secure: boolean,
  persistent: boolean,
  ttlSeconds: number,
) {
  const cookieName = secure ? HOST_SESSION_COOKIE : LEGACY_SESSION_COOKIE;
  const parts = [`${cookieName}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (persistent) parts.push(`Max-Age=${ttlSeconds}`);
  if (secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export async function revokeSession(env: AppEnv['Bindings'], id: string | undefined) {
  if (!id) return;
  await getDb(env).delete(authSessions).where(eq(authSessions.id, id));
  sessionCache.delete(id);
  sessionCacheEpoch += 1;
}

export async function listSessions(env: AppEnv['Bindings'], currentId: string | undefined) {
  const now = Math.floor(Date.now() / 1000);
  const rows = await getDb(env)
    .select({
      id: authSessions.id,
      userAgent: authSessions.userAgent,
      createdAt: authSessions.createdAt,
      expiresAt: authSessions.expiresAt,
      persistent: authSessions.persistent,
    })
    .from(authSessions)
    .where(gt(authSessions.expiresAt, now))
    .orderBy(authSessions.createdAt);
  return rows.map((row) => ({
    ...row,
    userAgent: row.userAgent ?? '',
    current: row.id === currentId,
  }));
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
  sessionCache.clear();
  sessionCacheEpoch += 1;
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
    if (await isAuthLocked(c)) {
      return rateLimitResponse(c);
    }
    const adminPassword = getAdminPassword(c.env);
    if (!adminPassword) {
      console.error({ event: 'auth-misconfigured', requestId: c.get('requestId') });
      return jsonError(c, 500, 'internal_error', 'Authentication is not configured');
    }
    if (await timingSafeEqual(token, adminPassword)) {
      c.set('authed', true);
      c.set('authMethod', 'bearer');
      c.header('X-Nav-Authenticated', 'true');
      await next();
      return;
    }
    const sessionId = await verifySessionToken(c.env, token);
    if (!sessionId) {
      const limited = await limitAuthAttempts(c);
      if (limited) return limited;
      return jsonError(c, 401, 'unauthorized', 'Invalid bearer token');
    }
    c.set('authed', true);
    c.set('authMethod', 'bearer');
    c.set('sessionId', sessionId);
    c.header('X-Nav-Authenticated', 'true');
    await next();
    return;
  }

  const cookieHeader = c.req.header('Cookie');
  const cookieToken =
    cookieValue(cookieHeader, HOST_SESSION_COOKIE) ??
    cookieValue(cookieHeader, LEGACY_SESSION_COOKIE);
  if (cookieToken) {
    const sessionId = await verifySessionToken(c.env, cookieToken);
    if (sessionId) {
      c.set('authed', true);
      c.set('authMethod', 'cookie');
      c.set('sessionId', sessionId);
    }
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
