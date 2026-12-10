import { env, exports } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchBookmarkMetadata } from '../../src/worker/metadata';

const API = 'https://example.com/api/v1';
const adminHeaders = {
  Authorization: 'Bearer dev-password',
  'Content-Type': 'application/json',
};

// 最小合法 1×1 PNG 魔数头 + 占位字节
const PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM bookmark_tags'),
    env.DB.prepare('DELETE FROM bookmarks'),
    env.DB.prepare('DELETE FROM tags'),
    env.DB.prepare('DELETE FROM categories WHERE system_key IS NULL'),
    env.DB.prepare('DELETE FROM settings'),
  ]);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('icon proxy & caching', () => {
  it('signs public & private bookmarks, blocks tampered signatures and unauthenticated private icons, and omits proxy for internal hosts', async () => {
    const publicRes = await exports.default.fetch(`${API}/bookmarks`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Public Site',
        url: 'https://public-icon.example.com',
        iconUrl: 'https://public-icon.example.com/logo.png',
        visibility: 'public',
      }),
    });
    const publicBookmark = await publicRes.json<{ iconProxyUrl: string | null }>();
    expect(publicBookmark.iconProxyUrl).toContain('/api/v1/icons/proxy?');
    expect(publicBookmark.iconProxyUrl).toContain('scope=public');

    const privateRes = await exports.default.fetch(`${API}/bookmarks`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Private Site',
        url: 'https://private-icon.example.com',
        iconUrl: 'https://private-icon.example.com/logo.svg',
        visibility: 'private',
      }),
    });
    const privateBookmark = await privateRes.json<{ iconProxyUrl: string | null }>();
    expect(privateBookmark.iconProxyUrl).toContain('scope=private');

    const internalRes = await exports.default.fetch(`${API}/bookmarks`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Router',
        url: 'http://192.168.1.1/admin',
        visibility: 'private',
      }),
    });
    const internalBookmark = await internalRes.json<{
      iconUrl: string | null;
      iconProxyUrl: string | null;
    }>();
    expect(internalBookmark.iconUrl).toBeNull();
    expect(internalBookmark.iconProxyUrl).toBeNull();

    // 篡改签名返回 403
    const tampered = `${publicBookmark.iconProxyUrl}x`;
    const tamperedRes = await exports.default.fetch(`https://example.com${tampered}`);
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
      { headers: { Authorization: 'Bearer dev-password' } },
    );
    expect(authedPrivate.status).toBe(200);
    expect(authedPrivate.headers.get('Content-Type')).toBe('image/svg+xml');
    expect(authedPrivate.headers.get('Cache-Control')).toBe('private, max-age=604800');
    expect(authedPrivate.headers.get('Content-Security-Policy')).toContain('sandbox');
  });

  it('falls back from failed direct icon to configured favicon proxy, caches public hits, and negative-caches 404s', async () => {
    await exports.default.fetch(`${API}/settings`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        faviconProxyEnabled: true,
        faviconProxyUrl: 'https://icons-cdn.example.com/{domain}.png',
      }),
    });
    const created = await (
      await exports.default.fetch(`${API}/bookmarks`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Fallback Site',
          url: 'https://fallback-site.example.com',
          iconUrl: 'https://fallback-site.example.com/broken.png',
          visibility: 'public',
        }),
      })
    ).json<{ iconProxyUrl: string }>();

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
    expect(first.headers.get('Content-Type')).toBe('image/png');
    expect(first.headers.get('Cache-Control')).toContain('public, max-age=604800');
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // 全部上游失败返回 404 短负缓存
    const dead = await (
      await exports.default.fetch(`${API}/bookmarks`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Dead Icon',
          url: 'https://dead-icon.example.com',
          visibility: 'public',
        }),
      })
    ).json<{ iconProxyUrl: string }>();
    const deadRes = await exports.default.fetch(`https://example.com${dead.iconProxyUrl}`);
    expect(deadRes.status).toBe(404);
    expect(deadRes.headers.get('Cache-Control')).toBe('public, max-age=3600');
  });

  it('when faviconProxyEnabled is false, keeps explicit public direct icon proxied with pv=off and skips domain fallback', async () => {
    await exports.default.fetch(`${API}/settings`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ faviconProxyEnabled: false }),
    });
    const withDirect = await (
      await exports.default.fetch(`${API}/bookmarks`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Direct Only',
          url: 'https://direct-only.example.com',
          iconUrl: 'https://direct-only.example.com/icon.png',
          visibility: 'public',
        }),
      })
    ).json<{ iconProxyUrl: string | null }>();
    expect(withDirect.iconProxyUrl).toContain('pv=off');
    expect(withDirect.iconProxyUrl).not.toContain('&d=');

    const noIcon = await (
      await exports.default.fetch(`${API}/bookmarks`, {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'No Icon',
          url: 'https://no-icon.example.com',
          visibility: 'public',
        }),
      })
    ).json<{ iconProxyUrl: string | null }>();
    expect(noIcon.iconProxyUrl).toBeNull();
  });

  it('ranks metadata link icons properly and rejects private-IP or mask-icon links', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            `<html><head>
              <title>Icon Priority</title>
              <link rel="mask-icon" href="/safari-pinned.svg">
              <link rel="icon" href="javascript:alert(1)">
              <link rel="apple-touch-icon" href="/apple.png">
              <link rel="shortcut icon" href="/fav.png">
            </head></html>`,
            { headers: { 'Content-Type': 'text/html' } },
          ),
      ),
    );
    const result = await fetchBookmarkMetadata('https://rank.example.com/', {
      faviconProxyEnabled: true,
      faviconProxyUrl: 'https://icons.example.com/{domain}.ico',
    });
    expect(result.metadata.iconUrl).toBe('https://rank.example.com/fav.png');

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            `<html><head>
              <title>Private Icon Smuggling</title>
              <link rel="icon" href="http://127.0.0.1:8080/internal.png">
            </head></html>`,
            { headers: { 'Content-Type': 'text/html' } },
          ),
      ),
    );
    const smuggled = await fetchBookmarkMetadata('https://smuggle.example.com/', {
      faviconProxyEnabled: false,
      faviconProxyUrl: 'https://icons.example.com/{domain}.ico',
    });
    expect(smuggled.metadata.iconUrl).toBe('');
  });
});
