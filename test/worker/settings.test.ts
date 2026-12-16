import type { Settings } from '../../src/shared/api/types';

import { beforeEach, describe, expect, it } from 'vitest';

import { adminHeaders, apiFetch, apiJson, resetDatabase } from './_helpers';

describe('settings api', () => {
  beforeEach(() => resetDatabase());

  it('returns default settings', async () => {
    const json = await apiJson<Settings>('/settings', { headers: adminHeaders });

    expect(json.faviconProxyUrl).toContain('{domain}');
    expect(json.faviconProxyEnabled).toBe(true);
    expect(json.searchEngines.length).toBe(5);
    expect(json.searchEngines.every((engine) => engine.builtin)).toBe(true);
    expect(json.defaultEngineId).toBe('google');
    expect(json.backgroundImageUrl).toBe('');
    expect(json.backgroundImageEnabled).toBe(false);
  });

  it('updates and persists favicon proxy settings across requests', async () => {
    const updated = await apiJson<Settings>('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        faviconProxyUrl: 'https://icons.duckduckgo.com/ip3/{domain}.ico',
        faviconProxyEnabled: false,
      }),
    });

    expect(updated.faviconProxyUrl).toBe('https://icons.duckduckgo.com/ip3/{domain}.ico');
    expect(updated.faviconProxyEnabled).toBe(false);

    const persisted = await apiJson<Settings>('/settings', { headers: adminHeaders });
    expect(persisted.faviconProxyUrl).toBe('https://icons.duckduckgo.com/ip3/{domain}.ico');
    expect(persisted.faviconProxyEnabled).toBe(false);
  });

  it('persists and clears background image settings', async () => {
    await apiJson<Settings>('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        backgroundImageUrl: 'https://example.com/wallpaper.jpg',
        backgroundImageEnabled: true,
      }),
    });

    const persisted = await apiJson<Settings>('/settings', { headers: adminHeaders });
    expect(persisted.backgroundImageUrl).toBe('https://example.com/wallpaper.jpg');
    expect(persisted.backgroundImageEnabled).toBe(true);

    await apiJson<Settings>('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ backgroundImageUrl: '', backgroundImageEnabled: false }),
    });

    const cleared = await apiJson<Settings>('/settings', { headers: adminHeaders });
    expect(cleared.backgroundImageUrl).toBe('');
    expect(cleared.backgroundImageEnabled).toBe(false);
  });

  it('rejects invalid background image url', async () => {
    const malformed = await apiFetch('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ backgroundImageUrl: 'not-a-url' }),
    });
    expect(malformed.status).toBe(400);

    const notHttps = await apiFetch('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ backgroundImageUrl: 'ftp://example.com/wallpaper.jpg' }),
    });
    expect(notHttps.status).toBe(400);
  });

  it('persists search engines, default engine, and protects builtin flags', async () => {
    const json = await apiJson<Settings>('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        searchEngines: [
          {
            id: 'google',
            name: 'Google',
            url: 'https://www.google.com/search?q={query}',
            builtin: false,
          },
          {
            id: 'zhihu',
            name: '知乎',
            url: 'https://www.zhihu.com/search?type=content&q={query}',
            builtin: false,
          },
        ],
        defaultEngineId: 'zhihu',
      }),
    });

    expect(json.defaultEngineId).toBe('zhihu');
    const idSet = new Set(json.searchEngines.map((engine) => engine.id));
    expect(idSet.has('zhihu')).toBe(true);
    // 内置引擎不可删除且不可被篡改 builtin 标志：5 内置 + 1 自定义
    expect(json.searchEngines.length).toBe(6);
    expect(json.searchEngines.find((engine) => engine.id === 'google')?.builtin).toBe(true);
  });

  it('rejects invalid search engine configurations, unsafe protocols, and empty updates', async () => {
    const invalidWithList = await apiFetch('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        searchEngines: [
          {
            id: 'google',
            name: 'Google',
            url: 'https://www.google.com/search?q={query}',
            builtin: true,
          },
        ],
        defaultEngineId: 'missing',
      }),
    });
    expect(invalidWithList.status).toBe(400);

    const standaloneInvalidDefault = await apiFetch('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ defaultEngineId: 'missing-engine' }),
    });
    expect(standaloneInvalidDefault.status).toBe(400);

    const missingPlaceholder = await apiFetch('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        searchEngines: [
          { id: 'google', name: 'Google', url: 'https://www.google.com/', builtin: true },
        ],
        defaultEngineId: 'google',
      }),
    });
    expect(missingPlaceholder.status).toBe(400);

    const unsafeEngine = await apiFetch('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        searchEngines: [
          { id: 'evil', name: 'Evil', url: 'javascript:alert({query})', builtin: false },
        ],
        defaultEngineId: 'evil',
      }),
    });
    expect(unsafeEngine.status).toBe(400);

    const tooManyEngines = await apiFetch('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        searchEngines: Array.from({ length: 18 }, (_, i) => ({
          id: `custom-${i}`,
          name: `Custom ${i}`,
          url: `https://search-${i}.example.com/?q={query}`,
          builtin: false,
        })),
      }),
    });
    expect(tooManyEngines.status).toBe(400);

    const missingDomainPlaceholder = await apiFetch('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ faviconProxyUrl: 'https://example.com/favicon.ico' }),
    });
    expect(missingDomainPlaceholder.status).toBe(400);

    const unsafeFavicon = await apiFetch('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ faviconProxyUrl: 'javascript:alert({domain})' }),
    });
    expect(unsafeFavicon.status).toBe(400);

    const emptyUpdate = await apiFetch('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({}),
    });
    expect(emptyUpdate.status).toBe(400);
  });

  it('uses the configured tool for standalone favicon requests', async () => {
    await apiJson<Settings>('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        faviconProxyUrl: 'https://icons.duckduckgo.com/ip3/{domain}.ico',
        faviconProxyEnabled: true,
      }),
    });

    const preview = await apiJson(
      '/bookmarks/favicon?url=https%3A%2F%2Fdevelopers.cloudflare.com%2Fworkers',
      { headers: adminHeaders },
    );

    expect(preview).toEqual({
      url: 'https://developers.cloudflare.com/workers',
      iconUrl: 'https://icons.duckduckgo.com/ip3/developers.cloudflare.com.ico',
      iconProxyUrl: expect.stringMatching(
        /^\/api\/v1\/icons\/proxy\?scope=private&d=developers\.cloudflare\.com&pv=[0-9a-f]{8}&sig=/,
      ),
      source: 'proxy',
    });
  });
});
