import type { Visibility } from '../../shared/api/types';
import type { AppEnv } from '../types';

import { Hono } from 'hono';

import { timingSafeEqual } from '../auth';
import { jsonError } from '../errors';
import { signIconProxyParams } from '../icon-proxy';
import { formatFaviconTemplate } from '../metadata/parse';
import { getFaviconSettings } from '../settings';
import { isDisallowedMetadataHost, isSafePublicHttpUrl } from '../validation';

const MAX_ICON_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;
const DIRECT_FETCH_TIMEOUT_MS = 4_000;
const FALLBACK_ICO_TIMEOUT_MS = 3_000;
const PUBLIC_CACHE_CONTROL = 'public, max-age=604800, stale-while-revalidate=2592000';
const PRIVATE_CACHE_CONTROL = 'private, max-age=604800';
const NEGATIVE_PUBLIC_CACHE_CONTROL = 'public, max-age=3600';
const NEGATIVE_PRIVATE_CACHE_CONTROL = 'private, max-age=3600';
const ICON_CSP = "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox";
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const ALLOWED_IMAGE_MIMES = new Map<string, string>([
  ['image/png', 'image/png'],
  ['image/x-icon', 'image/x-icon'],
  ['image/vnd.microsoft.icon', 'image/vnd.microsoft.icon'],
  ['image/svg+xml', 'image/svg+xml'],
  ['image/webp', 'image/webp'],
  ['image/jpeg', 'image/jpeg'],
  ['image/jpg', 'image/jpeg'],
  ['image/gif', 'image/gif'],
  ['image/avif', 'image/avif'],
]);

function sniffImageMime(bytes: Uint8Array, rawContentType: string | null): string | null {
  if (bytes.byteLength === 0) return null;

  const mediaType = (rawContentType ?? '').split(';', 1)[0]?.trim().toLowerCase() ?? '';
  // 明确拒收 HTML 或脚本文档，防止目标 200 返回错误页被当作图片缓存
  if (
    mediaType.includes('text/html') ||
    mediaType.includes('application/xhtml') ||
    mediaType.includes('javascript')
  ) {
    return null;
  }

  const headText = new TextDecoder()
    .decode(bytes.subarray(0, Math.min(bytes.byteLength, 256)))
    .trimStart()
    .toLowerCase();
  if (
    headText.startsWith('<!doctype html') ||
    headText.startsWith('<html') ||
    headText.startsWith('<script')
  ) {
    return null;
  }

  // 魔数嗅探优先于宽泛 Content-Type
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    (bytes[2] === 0x01 || bytes[2] === 0x02) &&
    bytes[3] === 0x00
  ) {
    return 'image/x-icon';
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return 'image/gif';
  }
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (headText.startsWith('<svg') || (headText.startsWith('<?xml') && headText.includes('<svg'))) {
    return 'image/svg+xml';
  }

  const allowed = ALLOWED_IMAGE_MIMES.get(mediaType);
  return allowed ?? null;
}

async function readBoundedBytes(response: Response): Promise<Uint8Array | null> {
  const lengthHeader = response.headers.get('Content-Length');
  if (lengthHeader) {
    const parsed = Number.parseInt(lengthHeader, 10);
    if (Number.isFinite(parsed) && parsed > MAX_ICON_BYTES) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
  }
  if (!response.body) return null;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let done = false;
  try {
    while (true) {
      const next = await reader.read();
      done = next.done;
      if (next.done) break;
      total += next.value.byteLength;
      if (total > MAX_ICON_BYTES) {
        return null;
      }
      chunks.push(next.value);
    }
  } catch {
    return null;
  } finally {
    if (!done) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function fetchIconCandidate(
  initialUrl: string,
  timeoutMs: number,
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  let currentUrl = initialUrl;
  const signal = AbortSignal.timeout(timeoutMs);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isSafePublicHttpUrl(currentUrl)) return null;

    let response: Response;
    try {
      response = await fetch(currentUrl, {
        signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; NavIconProxy/1.0)',
          Accept:
            'image/avif,image/webp,image/png,image/svg+xml,image/x-icon,image/*;q=0.8,*/*;q=0.1',
        },
        redirect: 'manual',
      });
    } catch {
      return null;
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get('Location');
      await response.body?.cancel().catch(() => undefined);
      if (!location || hop === MAX_REDIRECTS) return null;
      try {
        currentUrl = new URL(location, currentUrl).toString();
      } catch {
        return null;
      }
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }

    const bytes = await readBoundedBytes(response);
    if (!bytes) return null;

    const mime = sniffImageMime(bytes, response.headers.get('Content-Type'));
    if (!mime) return null;
    return { bytes, contentType: mime };
  }

  return null;
}

function buildSecurityHeaders(contentType: string, cacheControl: string): Headers {
  const headers = new Headers();
  headers.set('Content-Type', contentType);
  headers.set('Cache-Control', cacheControl);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'no-referrer');
  headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  headers.set('Content-Security-Policy', ICON_CSP);
  return headers;
}

function putInEdgeCache(
  c: { executionCtx: { waitUntil(promise: Promise<unknown>): void } },
  cacheKey: Request,
  response: Response,
) {
  const edgeCache = typeof caches !== 'undefined' ? caches.default : undefined;
  if (!edgeCache) return;
  try {
    const write = edgeCache.put(cacheKey, response.clone()).catch(() => undefined);
    try {
      c.executionCtx.waitUntil(write);
    } catch {
      void write;
    }
  } catch {
    /* ignore cache failures */
  }
}

const iconsRoutes = new Hono<AppEnv>();

iconsRoutes.get('/proxy', async (c) => {
  const rawScope = c.req.query('scope');
  const domain = (c.req.query('d') ?? '').trim().toLowerCase();
  const directUrl = (c.req.query('u') ?? '').trim();
  const pv = (c.req.query('pv') ?? '').trim();
  const sig = (c.req.query('sig') ?? '').trim();

  if (rawScope !== 'public' && rawScope !== 'private') {
    c.header('Cache-Control', 'private, no-store');
    return jsonError(c, 400, 'validation_error', 'Invalid icon proxy scope');
  }
  const scope: Visibility = rawScope;

  if (scope === 'private' && !c.get('authed')) {
    c.header('Cache-Control', 'private, no-store');
    return jsonError(c, 401, 'unauthorized', 'Authentication required');
  }

  if ((!domain && !directUrl) || !pv || !sig) {
    c.header('Cache-Control', 'private, no-store');
    return jsonError(c, 400, 'validation_error', 'Missing icon proxy parameters');
  }

  const expectedSig = await signIconProxyParams(c.env, { scope, domain, url: directUrl, pv });
  if (
    !expectedSig ||
    sig.length !== expectedSig.length ||
    !(await timingSafeEqual(sig, expectedSig))
  ) {
    c.header('Cache-Control', 'private, no-store');
    return jsonError(c, 403, 'forbidden', 'Invalid icon proxy signature');
  }

  if (directUrl && (directUrl.length > 2048 || !isSafePublicHttpUrl(directUrl))) {
    c.header('Cache-Control', 'private, no-store');
    return jsonError(c, 400, 'validation_error', 'Disallowed icon URL');
  }
  if (domain && isDisallowedMetadataHost(domain)) {
    c.header('Cache-Control', 'private, no-store');
    return jsonError(c, 400, 'validation_error', 'Disallowed icon domain');
  }

  const edgeCache =
    scope === 'public' && typeof caches !== 'undefined' ? caches.default : undefined;
  const cacheKey = new Request(c.req.url, { method: 'GET' });
  if (edgeCache) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        const hit = new Response(cached.body, cached);
        hit.headers.set('X-Icon-Cache', 'HIT');
        hit.headers.set('X-Request-Id', c.get('requestId'));
        return hit;
      }
    } catch {
      /* ignore edge cache read failures */
    }
  }

  let fetched: { bytes: Uint8Array; contentType: string } | null = null;
  if (directUrl) {
    fetched = await fetchIconCandidate(directUrl, DIRECT_FETCH_TIMEOUT_MS);
  }
  if (!fetched && domain && pv !== 'off') {
    const faviconOpts = await getFaviconSettings(c.get('db'));
    if (faviconOpts.faviconProxyEnabled) {
      const proxyUpstream = formatFaviconTemplate(faviconOpts.faviconProxyUrl, domain);
      fetched = await fetchIconCandidate(proxyUpstream, DIRECT_FETCH_TIMEOUT_MS);
    }
    if (!fetched) {
      fetched = await fetchIconCandidate(`https://${domain}/favicon.ico`, FALLBACK_ICO_TIMEOUT_MS);
    }
  }

  if (!fetched) {
    const negControl =
      scope === 'public' ? NEGATIVE_PUBLIC_CACHE_CONTROL : NEGATIVE_PRIVATE_CACHE_CONTROL;
    const notFound = new Response(null, {
      status: 404,
      headers: buildSecurityHeaders('text/plain; charset=utf-8', negControl),
    });
    notFound.headers.set('X-Icon-Cache', 'MISS');
    notFound.headers.set('X-Request-Id', c.get('requestId'));
    if (scope === 'public') {
      putInEdgeCache(c, cacheKey, notFound);
    }
    return notFound;
  }

  const cacheControl = scope === 'public' ? PUBLIC_CACHE_CONTROL : PRIVATE_CACHE_CONTROL;
  const headers = buildSecurityHeaders(fetched.contentType, cacheControl);
  headers.set('X-Icon-Cache', 'MISS');
  headers.set('X-Request-Id', c.get('requestId'));
  const response = new Response(fetched.bytes, { status: 200, headers });
  if (scope === 'public') {
    putInEdgeCache(c, cacheKey, response);
  }
  return response;
});

export default iconsRoutes;
