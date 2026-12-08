import type { Bookmark, BootstrapPayload, Category } from '../../src/shared/api/types';

import { env, exports } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';

const base = 'https://example.com/api/v1';
const admin = { Authorization: 'Bearer dev-password', 'Content-Type': 'application/json' };
const request = (path: string, init?: RequestInit) => exports.default.fetch(`${base}${path}`, init);
const write = (path: string, body: unknown, method = 'POST') =>
  request(path, { method, headers: admin, body: JSON.stringify(body) });

describe('bootstrap endpoint', () => {
  beforeEach(async () => {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM bookmark_tags'),
      env.DB.prepare('DELETE FROM bookmarks'),
      env.DB.prepare('DELETE FROM categories WHERE system_key IS NULL'),
      env.DB.prepare('DELETE FROM tags'),
      env.DB.prepare('DELETE FROM settings'),
    ]);
  });

  it('returns public payload without visibilityDefaults for guests', async () => {
    const common = (await (await request('/categories')).json<Category[]>()).find(
      (item) => item.systemKey === 'common',
    )!;
    const privCatRes = await write('/categories', { name: 'SecretCat', visibility: 'private' });
    const privCat = await privCatRes.json<Category>();

    await write('/bookmarks', {
      title: 'Common Link',
      url: 'https://common.example.com',
      categoryId: common.id,
      visibility: 'public',
      tags: ['PublicTag'],
    });
    await write('/bookmarks', {
      title: 'Secret Common Link',
      url: 'https://secret.example.com',
      categoryId: common.id,
      visibility: 'private',
      tags: ['PrivateTag'],
    });
    await write('/bookmarks', {
      title: 'Hidden Cat Link',
      url: 'https://hiddencat.example.com',
      categoryId: privCat.id,
      visibility: 'public',
    });

    const response = await request('/bootstrap');
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('X-Nav-Authenticated')).toBe('false');

    const payload = await response.json<BootstrapPayload>();
    expect(payload.authed).toBe(false);
    expect(payload.visibilityDefaults).toBeUndefined();
    expect(Object.keys(payload.settings).sort()).toEqual([
      'backgroundImageEnabled',
      'backgroundImageUrl',
      'defaultEngineId',
      'searchEngines',
    ]);
    expect(payload.categories.some((item) => item.slug === 'secretcat')).toBe(false);
    expect(payload.tags.map((item) => item.name)).toEqual(['PublicTag']);
    expect(payload.initialFeeds).toHaveLength(1);
    expect(payload.initialFeeds[0]).toMatchObject({ category: 'common', categoryOnly: true });
    expect(payload.initialFeeds[0].page.items.map((item) => item.title)).toEqual(['Common Link']);
  });

  it('returns private items, visibilityDefaults, and filtered landing feeds for admins', async () => {
    const devRes = await write('/categories', { name: 'Dev', visibility: 'public' });
    const dev = await devRes.json<Category>();
    const privSubRes = await write('/categories', {
      name: 'Internal',
      parentId: dev.id,
      visibility: 'private',
    });
    const privSub = await privSubRes.json<Category>();

    const created = await (
      await write('/bookmarks', {
        title: 'Internal Docs',
        url: 'https://internal.example.com',
        categoryId: privSub.id,
        visibility: 'public',
        tags: ['Docs'],
      })
    ).json<Bookmark>();

    const response = await request('/bootstrap?category=dev', { headers: admin });
    expect(response.status).toBe(200);
    expect(response.headers.get('X-Nav-Authenticated')).toBe('true');

    const payload = await response.json<BootstrapPayload>();
    expect(payload.authed).toBe(true);
    expect(payload.visibilityDefaults).toEqual({
      defaultCategoryVisibility: 'public',
      defaultBookmarkVisibility: 'public',
    });
    expect(payload.initialFeeds.some((entry) => entry.category === 'internal')).toBe(true);
    const internalFeed = payload.initialFeeds.find((entry) => entry.category === 'internal')!;
    expect(internalFeed.page.items.map((item) => item.id)).toEqual([created.id]);

    const searchRes = await request('/bootstrap?q=Internal&tag=docs&mode=site', {
      headers: admin,
    });
    const searchPayload = await searchRes.json<BootstrapPayload>();
    expect(searchPayload.initialFeeds).toHaveLength(1);
    expect(searchPayload.initialFeeds[0]).toMatchObject({ query: 'Internal', tag: 'docs' });
    expect(searchPayload.initialFeeds[0].page.items.map((item) => item.id)).toEqual([created.id]);

    for (let index = 1; index <= 15; index += 1) {
      await write('/bookmarks', {
        title: `Dev Link ${index}`,
        url: `https://dev-${index}.example.com`,
        categoryId: dev.id,
        visibility: 'public',
      });
    }
    const fullGroupRes = await request('/bootstrap?category=dev', { headers: admin });
    const fullGroupPayload = await fullGroupRes.json<BootstrapPayload>();
    const devDirectFeed = fullGroupPayload.initialFeeds.find((entry) => entry.category === 'dev')!;
    expect(devDirectFeed.page.items).toHaveLength(15);
    expect(devDirectFeed.page.nextCursor).toBeNull();
  });
});
