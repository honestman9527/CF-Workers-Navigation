import { env, exports } from 'cloudflare:workers';
import { drizzle } from 'drizzle-orm/d1';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createIconProxySigner, createMemoryIconProxySigner } from '../../src/worker/icon-proxy';
import { fetchBookmarkMetadata } from '../../src/worker/metadata';
import {
  archiveBookmark,
  copyBookmark,
  createBookmark,
  getBookmark,
  listBookmarks,
  previewBookmarkFavicon,
  restoreBookmark,
  searchBookmarks,
  updateBookmark,
} from '../../src/worker/services/bookmarks';
import { getBootstrapPayload } from '../../src/worker/services/bootstrap';
import { createCategory } from '../../src/worker/services/categories';
import { getPublicSettings, getSettings, updateSettings } from '../../src/worker/settings';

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

  it('produces complete signed DTOs directly from bookmark, settings, and bootstrap services with both WebCrypto and in-memory signers', async () => {
    const db = drizzle(env.DB);
    const webCryptoSigner = createIconProxySigner(env);
    const memorySigner = createMemoryIconProxySigner('unit-secret');
    const emptySigner = createIconProxySigner({ ADMIN_PASSWORD: '', SESSION_SECRET: '' });
    const emptyMemorySigner = createMemoryIconProxySigner('');

    const targetCategory = await createCategory(db, { name: 'ServiceCat', visibility: 'public' });

    // 直接调用 createBookmark 省略 iconUrl 时自动推导默认站点图标并附带签名代理地址
    const created = await createBookmark(
      db,
      {
        title: 'Direct Service Bookmark',
        url: 'https://service-dto.example.com/docs',
        visibility: 'public',
      },
      webCryptoSigner,
    );
    expect(created.iconUrl).toContain('service-dto.example.com');
    expect(created.iconProxyUrl).toMatch(
      /^\/api\/v1\/icons\/proxy\?scope=public&d=service-dto\.example\.com&pv=[0-9a-f]{8}&sig=/,
    );

    // 内网地址直接跳过默认代理图标与签名代理地址
    const internal = await createBookmark(
      db,
      {
        title: 'Local NAS',
        url: 'http://10.0.0.8/ui',
        visibility: 'private',
      },
      memorySigner,
    );
    expect(internal.iconUrl).toBeNull();
    expect(internal.iconProxyUrl).toBeNull();

    // 全部书签读/写/预览业务方法均产出完整 DTO
    const fetched = await getBookmark(db, created.id, true, memorySigner);
    expect(fetched.iconProxyUrl).toMatch(
      /^\/api\/v1\/icons\/proxy\?scope=public&d=service-dto\.example\.com&pv=[0-9a-f]{8}&sig=/,
    );

    const listed = await listBookmarks(db, { view: 'active' }, true, memorySigner);
    expect(listed.items.find((item) => item.id === created.id)?.iconProxyUrl).toBe(
      fetched.iconProxyUrl,
    );

    const searched = await searchBookmarks(db, 'Direct', { view: 'active' }, true, memorySigner);
    expect(searched.items.find((item) => item.id === created.id)?.iconProxyUrl).toBe(
      fetched.iconProxyUrl,
    );

    const updated = await updateBookmark(
      db,
      created.id,
      { title: 'Updated Direct Service' },
      memorySigner,
    );
    expect(updated.iconProxyUrl).toBe(fetched.iconProxyUrl);

    const copied = await copyBookmark(db, created.id, targetCategory.id, memorySigner);
    expect(copied.iconProxyUrl).toBe(fetched.iconProxyUrl);

    const archived = await archiveBookmark(db, created.id, memorySigner);
    expect(archived.iconProxyUrl).toBe(fetched.iconProxyUrl);

    const restored = await restoreBookmark(db, created.id, memorySigner);
    expect(restored.iconProxyUrl).toBe(fetched.iconProxyUrl);

    const faviconPreview = await previewBookmarkFavicon(
      db,
      'https://service-dto.example.com/docs',
      memorySigner,
    );
    expect(faviconPreview.source).toBe('proxy');
    expect(faviconPreview.iconProxyUrl).toContain('scope=private');

    // 设置与聚合启动业务模块直接返回带签名搜索引擎与书签的完整跨端 DTO
    const fullSettings = await getSettings(db, webCryptoSigner);
    expect(fullSettings.searchEngines.every((engine) => Boolean(engine.iconProxyUrl))).toBe(true);

    const publicSettings = await getPublicSettings(db, webCryptoSigner);
    expect(Object.keys(publicSettings).sort()).toEqual([
      'backgroundImageEnabled',
      'backgroundImageUrl',
      'defaultEngineId',
      'searchEngines',
    ]);
    expect(publicSettings.searchEngines).toEqual(fullSettings.searchEngines);

    const bootstrap = await getBootstrapPayload(
      db,
      { category: targetCategory.slug },
      true,
      webCryptoSigner,
    );
    expect(bootstrap.settings).toEqual(publicSettings);
    expect(bootstrap.initialFeeds[0]?.page.items[0]?.iconProxyUrl).toBe(created.iconProxyUrl);

    // 缺失签名密钥时安全降级为 null，不抛出未捕获异常
    const unsignedFull = await getSettings(db, emptySigner);
    expect(unsignedFull.searchEngines.every((engine) => engine.iconProxyUrl === null)).toBe(true);
    const unsignedMem = await getBookmark(db, created.id, true, emptyMemorySigner);
    expect(unsignedMem.iconProxyUrl).toBeNull();
  });

  it('rotates pv digest immediately across settings, public settings, bootstrap, and bookmarks when faviconProxyUrl changes', async () => {
    const db = drizzle(env.DB);
    const signer = createIconProxySigner(env);

    const bookmark = await createBookmark(
      db,
      {
        title: 'Template Rotation Site',
        url: 'https://rotate-pv.example.com',
        visibility: 'public',
      },
      signer,
    );
    const beforeSettings = await getPublicSettings(db, signer);
    const pvOf = (proxyUrl: string | null | undefined) =>
      new URL(`https://example.com${proxyUrl ?? ''}`).searchParams.get('pv');

    const oldBookmarkPv = pvOf(bookmark.iconProxyUrl);
    const oldEnginePv = pvOf(beforeSettings.searchEngines[0]?.iconProxyUrl);
    expect(oldBookmarkPv).toMatch(/^[0-9a-f]{8}$/);
    expect(oldEnginePv).toBe(oldBookmarkPv);

    const saved = await updateSettings(
      db,
      { faviconProxyUrl: 'https://rotated-icons.example.com/v2/{domain}.png' },
      signer,
    );
    const newEnginePv = pvOf(saved.searchEngines[0]?.iconProxyUrl);
    expect(newEnginePv).toMatch(/^[0-9a-f]{8}$/);
    expect(newEnginePv).not.toBe(oldEnginePv);

    const [afterPublic, afterBookmark, afterBootstrap] = await Promise.all([
      getPublicSettings(db, signer),
      getBookmark(db, bookmark.id, true, signer),
      getBootstrapPayload(db, { category: 'uncategorized' }, true, signer),
    ]);
    expect(pvOf(afterPublic.searchEngines[0]?.iconProxyUrl)).toBe(newEnginePv);
    expect(pvOf(afterBookmark.iconProxyUrl)).toBe(newEnginePv);
    expect(pvOf(afterBootstrap.settings.searchEngines[0]?.iconProxyUrl)).toBe(newEnginePv);
    expect(pvOf(afterBootstrap.initialFeeds[0]?.page.items[0]?.iconProxyUrl)).toBe(newEnginePv);
  });
});
