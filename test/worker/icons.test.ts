import type {
  Bookmark,
  BootstrapPayload,
  FaviconPreview,
  PublicSettings,
  Settings,
} from '../../src/shared/api/types';

import { exports } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { adminHeaders, apiJson, authOnlyHeaders, createBookmark, resetDatabase } from './_helpers';

// 最小合法 1×1 PNG 魔数头 + 占位字节
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

beforeEach(() => resetDatabase());

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('icon proxy & caching', () => {
  it('signs public & private bookmarks, blocks tampered signatures and unauthenticated private icons, and omits proxy for internal hosts', async () => {
    const publicBookmark = await createBookmark({
      title: 'Public Site',
      url: 'https://public-icon.example.com',
      iconUrl: 'https://public-icon.example.com/logo.png',
      visibility: 'public',
    });
    expect(publicBookmark.iconProxyUrl).toContain('/api/v1/icons/proxy?');
    expect(publicBookmark.iconProxyUrl).toContain('scope=public');

    const privateBookmark = await createBookmark({
      title: 'Private Site',
      url: 'https://private-icon.example.com',
      iconUrl: 'https://private-icon.example.com/logo.svg',
      visibility: 'private',
    });
    expect(privateBookmark.iconProxyUrl).toContain('scope=private');

    const internalBookmark = await createBookmark({
      title: 'Router',
      url: 'http://192.168.1.1/admin',
      visibility: 'private',
    });
    expect(internalBookmark.iconUrl).toBeNull();
    expect(internalBookmark.iconProxyUrl).toBeNull();

    // 篡改签名返回 403
    const tamperedRes = await exports.default.fetch(
      `https://example.com${publicBookmark.iconProxyUrl}x`,
    );
    expect(tamperedRes.status).toBe(403);

    // 未登录访问 private 图标返回 401
    const unauthedPrivate = await exports.default.fetch(
      `https://example.com${privateBookmark.iconProxyUrl}`,
    );
    expect(unauthedPrivate.status).toBe(401);
    expect(unauthedPrivate.headers.get('Cache-Control')).toBe('private, no-store');

    // 已登录访问 private SVG 图标返回 private 缓存头与 sandbox CSP
    const fetchSpy = vi.fn(
      async () =>
        new Response('<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>', {
          status: 200,
          headers: { 'Content-Type': 'image/svg+xml; charset=utf-8' },
        }),
    );
    vi.stubGlobal('fetch', fetchSpy);
    const authedPrivate = await exports.default.fetch(
      `https://example.com${privateBookmark.iconProxyUrl}`,
      { headers: authOnlyHeaders },
    );
    expect(authedPrivate.status).toBe(200);
    expect(authedPrivate.headers.get('Content-Type')).toBe('image/svg+xml');
    expect(authedPrivate.headers.get('Cache-Control')).toBe('private, max-age=604800');
    expect(authedPrivate.headers.get('Content-Security-Policy')).toContain('sandbox');
  });

  it('falls back from failed direct icon to configured favicon proxy, caches public hits, and negative-caches 404s', async () => {
    await apiJson<Settings>('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        faviconProxyEnabled: true,
        faviconProxyUrl: 'https://icons-cdn.example.com/{domain}.png',
      }),
    });

    const created = await createBookmark({
      title: 'Fallback Site',
      url: 'https://fallback-site.example.com',
      iconUrl: 'https://fallback-site.example.com/broken.png',
      visibility: 'public',
    });

    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const target = String(input);
      if (target.includes('broken.png')) return new Response('nope', { status: 404 });
      if (target === 'https://icons-cdn.example.com/fallback-site.example.com.png') {
        return new Response(PNG_BYTES, { status: 200, headers: { 'Content-Type': 'image/png' } });
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchSpy);

    const first = await exports.default.fetch(`https://example.com${created.iconProxyUrl}`);
    expect(first.status).toBe(200);
    expect(first.headers.get('X-Icon-Cache')).toBe('MISS');
    expect(first.headers.get('Content-Type')).toBe('image/png');
    expect(first.headers.get('Cache-Control')).toContain('public, max-age=604800');
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // 二次请求命中边缘缓存，不再触发上游 fetch
    const second = await exports.default.fetch(`https://example.com${created.iconProxyUrl}`);
    expect(second.status).toBe(200);
    expect(second.headers.get('X-Icon-Cache')).toBe('HIT');
    expect(second.headers.get('Content-Type')).toBe('image/png');
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // 全部上游失败返回 404 短负缓存，二次请求命中负缓存不重发上游请求
    const dead = await createBookmark({
      title: 'Dead Icon',
      url: 'https://dead-icon.example.com',
      visibility: 'public',
    });
    fetchSpy.mockClear();

    const deadFirst = await exports.default.fetch(`https://example.com${dead.iconProxyUrl}`);
    expect(deadFirst.status).toBe(404);
    expect(deadFirst.headers.get('X-Icon-Cache')).toBe('MISS');
    expect(deadFirst.headers.get('Cache-Control')).toBe('public, max-age=3600');
    const callsAfterFirstMiss = fetchSpy.mock.calls.length;
    expect(callsAfterFirstMiss).toBeGreaterThan(0);

    const deadSecond = await exports.default.fetch(`https://example.com${dead.iconProxyUrl}`);
    expect(deadSecond.status).toBe(404);
    expect(deadSecond.headers.get('X-Icon-Cache')).toBe('HIT');
    expect(fetchSpy).toHaveBeenCalledTimes(callsAfterFirstMiss);
  });

  it('rejects redirects to private/loopback IPs, masqueraded HTML responses, and oversized icons', async () => {
    await apiJson<Settings>('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ faviconProxyEnabled: false }),
    });

    // 1. 3xx 重定向到内网/回环 IP 被拒绝且不跟随二次请求
    const redirectBookmark = await createBookmark({
      title: 'Redirect SSRF',
      url: 'https://redirect-icon.example.com',
      iconUrl: 'https://redirect-icon.example.com/ssrf.png',
      visibility: 'private',
    });
    const redirectFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual');
      return new Response(null, {
        status: 302,
        headers: { Location: 'http://127.0.0.1:8080/internal.png' },
      });
    });
    vi.stubGlobal('fetch', redirectFetch);

    const redirectRes = await exports.default.fetch(
      `https://example.com${redirectBookmark.iconProxyUrl}`,
      { headers: authOnlyHeaders },
    );
    expect(redirectRes.status).toBe(404);
    expect(redirectFetch).toHaveBeenCalledTimes(1);

    // 2. 200 HTML 伪装为 image/png 被魔数/头部嗅探拒绝
    const htmlBookmark = await createBookmark({
      title: 'HTML Masquerade',
      url: 'https://html-icon.example.com',
      iconUrl: 'https://html-icon.example.com/fake.png',
      visibility: 'private',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('<!doctype html><html><body>Not an image</body></html>', {
            status: 200,
            headers: { 'Content-Type': 'image/png' },
          }),
      ),
    );
    const htmlRes = await exports.default.fetch(`https://example.com${htmlBookmark.iconProxyUrl}`, {
      headers: authOnlyHeaders,
    });
    expect(htmlRes.status).toBe(404);

    // 3. 超过 512 KiB 的响应被拒绝（包括声明 Content-Length 和无 Content-Length 的流式大响应）
    const oversizedBookmark = await createBookmark({
      title: 'Oversized Icon',
      url: 'https://huge-icon.example.com',
      iconUrl: 'https://huge-icon.example.com/huge.png',
      visibility: 'private',
    });
    const hugeBytes = new Uint8Array(512 * 1024 + 64);
    hugeBytes.set(PNG_BYTES, 0);

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(hugeBytes, {
            status: 200,
            headers: {
              'Content-Type': 'image/png',
              'Content-Length': String(hugeBytes.byteLength),
            },
          }),
      ),
    );
    const headerOversized = await exports.default.fetch(
      `https://example.com${oversizedBookmark.iconProxyUrl}`,
      { headers: authOnlyHeaders },
    );
    expect(headerOversized.status).toBe(404);

    const cancel = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(hugeBytes);
                controller.close();
              },
              cancel,
            }),
            { status: 200, headers: { 'Content-Type': 'image/png' } },
          ),
      ),
    );
    const streamOversized = await exports.default.fetch(
      `https://example.com${oversizedBookmark.iconProxyUrl}`,
      { headers: authOnlyHeaders },
    );
    expect(streamOversized.status).toBe(404);
  });

  it('when faviconProxyEnabled is false, keeps explicit public direct icon proxied with pv=off and skips domain fallback', async () => {
    await apiJson<Settings>('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ faviconProxyEnabled: false }),
    });
    const withDirect = await createBookmark({
      title: 'Direct Only',
      url: 'https://direct-only.example.com',
      iconUrl: 'https://direct-only.example.com/icon.png',
      visibility: 'public',
    });
    expect(withDirect.iconProxyUrl).toContain('pv=off');
    expect(withDirect.iconProxyUrl).not.toContain('&d=');

    const noIcon = await createBookmark({
      title: 'No Icon',
      url: 'https://no-icon.example.com',
      visibility: 'public',
    });
    expect(noIcon.iconProxyUrl).toBeNull();
  });

  it('rotates pv digest immediately across public settings, bootstrap, bookmark detail, and favicon preview when faviconProxyUrl changes', async () => {
    const bookmark = await createBookmark({
      title: 'Template Rotation Site',
      url: 'https://rotate-pv.example.com',
      visibility: 'public',
    });
    const beforePublic = await apiJson<PublicSettings>('/settings/public');
    const pvOf = (proxyUrl: string | null | undefined) =>
      new URL(`https://example.com${proxyUrl ?? ''}`).searchParams.get('pv');

    const oldBookmarkPv = pvOf(bookmark.iconProxyUrl);
    const oldEnginePv = pvOf(beforePublic.searchEngines[0]?.iconProxyUrl);
    expect(oldBookmarkPv).toMatch(/^[0-9a-f]{8}$/);
    expect(oldEnginePv).toBe(oldBookmarkPv);

    const saved = await apiJson<Settings>('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        faviconProxyUrl: 'https://rotated-icons.example.com/v2/{domain}.png',
      }),
    });
    const newEnginePv = pvOf(saved.searchEngines[0]?.iconProxyUrl);
    expect(newEnginePv).toMatch(/^[0-9a-f]{8}$/);
    expect(newEnginePv).not.toBe(oldEnginePv);

    const [afterPublic, afterBookmark, afterBootstrap, afterPreview] = await Promise.all([
      apiJson<PublicSettings>('/settings/public'),
      apiJson<Bookmark>(`/bookmarks/${bookmark.id}`, { headers: authOnlyHeaders }),
      apiJson<BootstrapPayload>('/bootstrap?category=uncategorized', { headers: authOnlyHeaders }),
      apiJson<FaviconPreview>('/bookmarks/favicon?url=https%3A%2F%2Frotate-pv.example.com', {
        headers: authOnlyHeaders,
      }),
    ]);

    expect(pvOf(afterPublic.searchEngines[0]?.iconProxyUrl)).toBe(newEnginePv);
    expect(pvOf(afterBookmark.iconProxyUrl)).toBe(newEnginePv);
    expect(pvOf(afterBootstrap.settings.searchEngines[0]?.iconProxyUrl)).toBe(newEnginePv);
    expect(pvOf(afterBootstrap.initialFeeds[0]?.page.items[0]?.iconProxyUrl)).toBe(newEnginePv);
    expect(pvOf(afterPreview.iconProxyUrl)).toBe(newEnginePv);
  });
});
