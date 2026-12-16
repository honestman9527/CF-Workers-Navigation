import type { BootstrapPayload, Category } from '../../src/shared/api/types';

import { beforeEach, describe, expect, it } from 'vitest';

import {
  adminHeaders,
  apiFetch,
  apiJson,
  createBookmark,
  createCategory,
  resetDatabase,
} from './_helpers';

describe('bootstrap endpoint', () => {
  beforeEach(() => resetDatabase());

  it('returns public payload without visibilityDefaults for guests', async () => {
    const common = (await apiJson<Category[]>('/categories')).find(
      (item) => item.systemKey === 'common',
    )!;
    const privCat = await createCategory({ name: 'SecretCat', visibility: 'private' });

    await createBookmark({
      title: 'Common Link',
      url: 'https://common.example.com',
      categoryId: common.id,
      visibility: 'public',
      tags: ['PublicTag'],
    });
    await createBookmark({
      title: 'Secret Common Link',
      url: 'https://secret.example.com',
      categoryId: common.id,
      visibility: 'private',
      tags: ['PrivateTag'],
    });
    await createBookmark({
      title: 'Hidden Cat Link',
      url: 'https://hiddencat.example.com',
      categoryId: privCat.id,
      visibility: 'public',
    });

    const response = await apiFetch('/bootstrap');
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
    const dev = await createCategory({ name: 'Dev', visibility: 'public' });
    const privSub = await createCategory({
      name: 'Internal',
      parentId: dev.id,
      visibility: 'private',
    });

    const created = await createBookmark({
      title: 'Internal Docs',
      url: 'https://internal.example.com',
      categoryId: privSub.id,
      visibility: 'public',
      tags: ['Docs'],
    });

    const response = await apiFetch('/bootstrap?category=dev', { headers: adminHeaders });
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

    const searchPayload = await apiJson<BootstrapPayload>(
      '/bootstrap?q=Internal&tag=docs&mode=site',
      { headers: adminHeaders },
    );
    expect(searchPayload.initialFeeds).toHaveLength(1);
    expect(searchPayload.initialFeeds[0]).toMatchObject({ query: 'Internal', tag: 'docs' });
    expect(searchPayload.initialFeeds[0].page.items.map((item) => item.id)).toEqual([created.id]);

    for (let index = 1; index <= 15; index += 1) {
      await createBookmark({
        title: `Dev Link ${index}`,
        url: `https://dev-${index}.example.com`,
        categoryId: dev.id,
        visibility: 'public',
      });
    }
    const fullGroupPayload = await apiJson<BootstrapPayload>('/bootstrap?category=dev', {
      headers: adminHeaders,
    });
    const devDirectFeed = fullGroupPayload.initialFeeds.find((entry) => entry.category === 'dev')!;
    expect(devDirectFeed.page.items).toHaveLength(15);
    expect(devDirectFeed.page.nextCursor).toBeNull();
  });
});
