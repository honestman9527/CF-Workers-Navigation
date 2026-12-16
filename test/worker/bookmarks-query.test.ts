import type { BookmarkPage } from '../../src/shared/api/types';

import { beforeEach, describe, expect, it } from 'vitest';

import {
  adminHeaders,
  apiFetch,
  createBookmark,
  createCategory,
  listBookmarks,
  resetDatabase,
  searchBookmarks,
} from './_helpers';

beforeEach(() => resetDatabase());

describe('bookmark pagination and filters', () => {
  it('paginates with an opaque cursor without duplicates', async () => {
    const created = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        createBookmark({
          title: `Cursor ${index}`,
          url: `https://cursor-${index}.example.com`,
          tags: ['CursorPagination'],
        }),
      ),
    );

    const first = await listBookmarks('?limit=2&tag=cursorpagination');
    expect(first.response.status).toBe(200);
    expect(first.page.items).toHaveLength(2);
    expect(first.page.nextCursor).toEqual(expect.any(String));

    const second = await listBookmarks(
      `?limit=2&tag=cursorpagination&cursor=${encodeURIComponent(first.page.nextCursor!)}`,
    );
    expect(second.page.items).toHaveLength(2);
    const third = await listBookmarks(
      `?limit=2&tag=cursorpagination&cursor=${encodeURIComponent(second.page.nextCursor!)}`,
    );
    expect(third.page.items).toHaveLength(1);
    expect(third.page.nextCursor).toBeNull();

    const ids = [...first.page.items, ...second.page.items, ...third.page.items].map(
      ({ id }) => id,
    );
    expect(new Set(ids).size).toBe(5);
    expect(ids.sort()).toEqual(created.map(({ id }) => id).sort());
  });

  it('rejects invalid cursor, limit, offset, and category query parameters', async () => {
    const invalidCursor = await apiFetch('/bookmarks?cursor=invalid', { headers: adminHeaders });
    expect(invalidCursor.status).toBe(400);
    expect(await invalidCursor.json()).toMatchObject({ error: { code: 'validation_error' } });

    const invalidLimit = await apiFetch('/bookmarks?limit=101', { headers: adminHeaders });
    expect(invalidLimit.status).toBe(400);

    const excessiveOffset = await apiFetch('/bookmarks?offset=100001', { headers: adminHeaders });
    expect(excessiveOffset.status).toBe(400);

    const overlongCategory = await apiFetch(
      `/bookmarks?category=${encodeURIComponent('x'.repeat(65))}`,
      { headers: adminHeaders },
    );
    expect(overlongCategory.status).toBe(400);
  });

  it.each([null, [], 1, 'cursor', {}, { id: -1, rank: 0, createdAt: '2026-10-01' }])(
    'rejects a decodable invalid cursor %j for lists and search',
    async (value) => {
      const cursor = btoa(JSON.stringify(value))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/, '');
      for (const path of [
        `/bookmarks?cursor=${cursor}`,
        `/bookmarks/search?q=example&cursor=${cursor}`,
      ]) {
        const response = await apiFetch(path, { headers: adminHeaders });
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({ error: { code: 'validation_error' } });
      }
    },
  );

  it('paginates with offset + total without duplicates and omits total in cursor mode', async () => {
    const created = await Promise.all(
      Array.from({ length: 5 }, (_, index) =>
        createBookmark({
          title: `Offset ${index}`,
          url: `https://offset-${index}.example.com`,
          tags: ['OffsetPagination'],
        }),
      ),
    );

    const first = await listBookmarks('?limit=2&offset=0&tag=offsetpagination');
    expect(first.response.status).toBe(200);
    expect(first.page.items).toHaveLength(2);
    expect(first.page.total).toBe(5);
    expect(first.page.nextCursor).toBeNull();

    const second = await listBookmarks('?limit=2&offset=2&tag=offsetpagination');
    expect(second.page.items).toHaveLength(2);
    expect(second.page.total).toBe(5);

    const third = await listBookmarks('?limit=2&offset=4&tag=offsetpagination');
    expect(third.page.items).toHaveLength(1);
    expect(third.page.total).toBe(5);

    const ids = [...first.page.items, ...second.page.items, ...third.page.items].map(
      ({ id }) => id,
    );
    expect(new Set(ids).size).toBe(5);
    expect(ids.sort()).toEqual(created.map(({ id }) => id).sort());

    const empty = await listBookmarks('?limit=2&offset=99&tag=offsetpagination');
    expect(empty.page.items).toEqual([]);
    expect(empty.page.total).toBe(5);
    expect(empty.page.nextCursor).toBeNull();

    // 未携带 offset 时不返回 total，保持游标契约
    const cursorMode = await listBookmarks('?tag=offsetpagination&limit=10');
    expect(cursorMode.page.items).toHaveLength(5);
    expect(cursorMode.page.total).toBeUndefined();
  });

  it('combines tag and status filters', async () => {
    const active = await createBookmark({
      title: 'Active React',
      url: 'https://active-react.example.com',
      tags: ['React'],
    });
    const archived = await createBookmark({
      title: 'Archived React',
      url: 'https://archived-react.example.com',
      tags: ['React'],
    });
    await apiFetch(`/bookmarks/${archived.id}/archive`, {
      method: 'POST',
      headers: adminHeaders,
    });

    const filtered = await listBookmarks('?tag=react');
    expect(filtered.page.items.map(({ id }) => id)).toEqual([active.id]);
    const archive = await listBookmarks('?view=archive&tag=react');
    expect(archive.page.items.map(({ id }) => id)).toContain(archived.id);
  });

  it('filters by category including its subtree and combines with tags', async () => {
    const work = await createCategory({ name: '开发' });
    const docs = await createCategory({ name: '文档', parentId: work.id });
    const life = await createCategory({ name: '生活' });
    const direct = await createBookmark({
      title: '开发首页',
      url: 'https://dev-home.example.com',
      categoryId: work.id,
      tags: ['工具'],
    });
    const child = await createBookmark({
      title: '文档页',
      url: 'https://docs-page.example.com',
      categoryId: docs.id,
      tags: ['工具'],
    });
    const lifeBm = await createBookmark({
      title: '生活站',
      url: 'https://life.example.com',
      categoryId: life.id,
    });
    const uncategorized = await createBookmark({
      title: '散落',
      url: 'https://loose.example.com',
      tags: ['工具'],
    });

    const subtree = await listBookmarks(`?category=${encodeURIComponent(work.slug)}`);
    expect(subtree.page.items.map(({ id }) => id).sort()).toEqual([direct.id, child.id].sort());

    const directOnly = await listBookmarks(`?category=${encodeURIComponent(docs.slug)}`);
    expect(directOnly.page.items.map(({ id }) => id)).toEqual([child.id]);

    const uncat = await listBookmarks('?category=uncategorized');
    const uncatIds = uncat.page.items.map(({ id }) => id);
    expect(uncatIds).toContain(uncategorized.id);
    expect(uncatIds).not.toContain(direct.id);
    expect(uncatIds).not.toContain(child.id);

    const combined = await listBookmarks(`?category=${encodeURIComponent(work.slug)}&tag=工具`);
    expect(combined.page.items.map(({ id }) => id)).toEqual(
      expect.arrayContaining([direct.id, child.id]),
    );
    expect(combined.page.items.map(({ id }) => id)).not.toContain(lifeBm.id);

    const unknown = await listBookmarks('?category=nonexistent-category');
    expect(unknown.page.items).toEqual([]);
  });
});

describe('bookmark search', () => {
  it('matches title, URL, and description and refreshes FTS content after updates', async () => {
    const titleMatch = await createBookmark({
      title: 'Cloudflare Workers Docs',
      url: 'https://workers-docs.example.com',
    });
    const urlMatch = await createBookmark({
      title: 'Runtime',
      url: 'https://nodejs.example.com/runtime',
    });
    const descriptionMatch = await createBookmark({
      title: 'Tool',
      url: 'https://description.example.com',
      description: 'Built for nodejs services',
    });

    expect((await searchBookmarks('cloud')).page?.items.map(({ id }) => id)).toContain(
      titleMatch.id,
    );
    const nodeIds = (await searchBookmarks('nodejs')).page?.items.map(({ id }) => id);
    expect(nodeIds).toEqual(expect.arrayContaining([urlMatch.id, descriptionMatch.id]));

    await apiFetch(`/bookmarks/${titleMatch.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ title: 'Renamed Platform Guide' }),
    });
    expect((await searchBookmarks('cloud')).page?.items.map(({ id }) => id)).not.toContain(
      titleMatch.id,
    );
    expect((await searchBookmarks('platform')).page?.items.map(({ id }) => id)).toContain(
      titleMatch.id,
    );
  });

  it('supports OR terms, special characters, punctuation-only and NUL FTS queries cleanly', async () => {
    const google = await createBookmark({
      title: 'Google Search',
      url: 'https://google-query.example.com',
    });
    const maps = await createBookmark({
      title: 'Maps Service',
      url: 'https://maps-query.example.com',
    });
    await createBookmark({ title: 'Learn C++ Today', url: 'https://cpp-query.example.com' });

    const ids = (await searchBookmarks('google maps')).page?.items.map(({ id }) => id);
    expect(ids).toEqual(expect.arrayContaining([google.id, maps.id]));
    for (const query of ['C++', '"react', '*', '(test']) {
      expect((await searchBookmarks(query)).response.status).toBe(200);
    }
    expect((await searchBookmarks('zzznoresultzzz')).page).toEqual({
      items: [],
      nextCursor: null,
    });

    const cursorPunct = await searchBookmarks('--- !!! ()');
    expect(cursorPunct.response.status).toBe(200);
    expect(cursorPunct.page).toEqual({ items: [], nextCursor: null });

    const offsetPunct = await searchBookmarks('---', { offset: '0' });
    expect(offsetPunct.response.status).toBe(200);
    expect(offsetPunct.page).toEqual({ items: [], nextCursor: null, total: 0 });

    const nulSearch = await apiFetch(`/bookmarks/search?q=${encodeURIComponent('a\u0000b')}`);
    expect(nulSearch.status).toBe(200);
    expect(await nulSearch.json()).toEqual({ items: [], nextCursor: null });
  });

  it('paginates search results with a cursor', async () => {
    await Promise.all(
      Array.from({ length: 3 }, (_, index) =>
        createBookmark({
          title: `Search Cursor Shared ${index}`,
          url: `https://search-cursor-${index}.example.com`,
        }),
      ),
    );

    const first = await searchBookmarks('shared', { limit: '2' });
    expect(first.page?.items).toHaveLength(2);
    expect(first.page?.nextCursor).toEqual(expect.any(String));
    const second = await searchBookmarks('shared', {
      limit: '2',
      cursor: first.page!.nextCursor!,
    });
    expect(second.page?.items).toHaveLength(1);
    expect(second.page?.nextCursor).toBeNull();
    const ids = [...first.page!.items, ...second.page!.items].map(({ id }) => id);
    expect(new Set(ids).size).toBe(3);
  });

  it('paginates search results with offset + total', async () => {
    await Promise.all(
      Array.from({ length: 3 }, (_, index) =>
        createBookmark({
          title: `Search Offset Unique ${index}`,
          url: `https://search-offset-${index}.example.com`,
        }),
      ),
    );

    const first = await searchBookmarks('unique', { limit: '2', offset: '0' });
    expect(first.page?.items).toHaveLength(2);
    expect(first.page?.total).toBe(3);
    expect(first.page?.nextCursor).toBeNull();

    const second = await searchBookmarks('unique', { limit: '2', offset: '2' });
    expect(second.page?.items).toHaveLength(1);
    expect(second.page?.total).toBe(3);
    const ids = [...first.page!.items, ...second.page!.items].map(({ id }) => id);
    expect(new Set(ids).size).toBe(3);
  });

  it('applies view, category, and tag filters to search with pagination', async () => {
    const category = await createCategory({ name: 'SearchCat' });
    const activeOne = await createBookmark({
      title: 'Filtered Search Shared',
      url: 'https://filtered-search-1.example.com',
      categoryId: category.id,
      tags: ['SearchFilter'],
    });
    const activeTwo = await createBookmark({
      title: 'Filtered Search Shared',
      url: 'https://filtered-search-2.example.com',
      categoryId: category.id,
      tags: ['SearchFilter'],
    });
    const archived = await createBookmark({
      title: 'Filtered Search Shared',
      url: 'https://filtered-search-archived.example.com',
      categoryId: category.id,
      tags: ['SearchFilter'],
    });
    await createBookmark({ title: 'Filtered Search Other', url: 'https://filtered-other.test' });
    await apiFetch(`/bookmarks/${archived.id}/archive`, {
      method: 'POST',
      headers: adminHeaders,
    });

    const first = await searchBookmarks('filtered', {
      category: category.slug,
      tag: 'searchfilter',
      limit: '1',
    });
    expect(first.page?.items).toHaveLength(1);
    const second = await searchBookmarks('filtered', {
      category: category.slug,
      tag: 'searchfilter',
      limit: '1',
      cursor: first.page!.nextCursor!,
    });
    expect([...first.page!.items, ...second.page!.items].map(({ id }) => id).sort()).toEqual(
      [activeOne.id, activeTwo.id].sort(),
    );

    const archive = await searchBookmarks('filtered', {
      view: 'archive',
      tag: 'searchfilter',
    });
    expect(archive.page?.items.map(({ id }) => id)).toEqual([archived.id]);
  });
});

describe('untagged bookmark filter', () => {
  it('distinguishes uncategorized and untagged, including a real untagged tag', async () => {
    const category = await createCategory({ name: 'Empty tag checks' });
    const empty = await createBookmark({
      title: 'No labels',
      url: 'https://untagged.test/empty',
      categoryId: category.id,
    });
    const tagged = await createBookmark({
      title: 'With labels',
      url: 'https://untagged.test/tagged',
      tags: ['untagged'],
    });
    const both = await createBookmark({ title: 'Neither', url: 'https://untagged.test/both' });
    const ids = (page: BookmarkPage) => page.items.map((item) => item.id);
    expect(ids((await listBookmarks('?untagged=true')).page)).toEqual(
      expect.arrayContaining([empty.id, both.id]),
    );
    expect(ids((await listBookmarks('?untagged=true')).page)).not.toContain(tagged.id);
    const uncategorized = ids((await listBookmarks('?category=uncategorized&limit=100')).page);
    expect(uncategorized).toContain(tagged.id);
    expect(uncategorized).not.toContain(empty.id);
    expect(ids((await listBookmarks('?tag=untagged')).page)).toContain(tagged.id);
    expect((await listBookmarks('?tag=untagged&untagged=true')).page.items).toEqual([]);
    expect(ids((await listBookmarks('?untagged=false')).page)).toContain(tagged.id);
    const update = await apiFetch(`/bookmarks/${tagged.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ tags: [] }),
    });
    expect(update.status).toBe(200);
    expect(ids((await listBookmarks('?untagged=true')).page)).toContain(tagged.id);
  });

  it('applies the same filter to list/search cursors, totals and lifecycle states', async () => {
    const category = await createCategory({ name: 'Emptyfilter pagination' });
    const scopedListBookmarks = (query: string) =>
      listBookmarks(`?category=${category.slug}&${query.slice(1)}`);
    const first = await createBookmark({
      categoryId: category.id,
      title: 'Emptyfilter first',
      url: 'https://emptyfilter.test/first',
    });
    const second = await createBookmark({
      categoryId: category.id,
      title: 'Emptyfilter second',
      url: 'https://emptyfilter.test/second',
    });
    await createBookmark({
      categoryId: category.id,
      title: 'Emptyfilter tagged',
      url: 'https://emptyfilter.test/tagged',
      tags: ['label'],
    });
    const archived = await createBookmark({
      categoryId: category.id,
      title: 'Emptyfilter archive',
      url: 'https://emptyfilter.test/archive',
    });
    const trash = await createBookmark({
      categoryId: category.id,
      title: 'Emptyfilter trash',
      url: 'https://emptyfilter.test/trash',
    });
    expect(
      (
        await apiFetch(`/bookmarks/${archived.id}/archive`, {
          method: 'POST',
          headers: adminHeaders,
        })
      ).status,
    ).toBe(200);
    expect(
      (await apiFetch(`/bookmarks/${trash.id}`, { method: 'DELETE', headers: adminHeaders }))
        .status,
    ).toBe(204);

    const list = (await scopedListBookmarks('?untagged=1&limit=1')).page;
    expect(list.items).toHaveLength(1);
    expect(list.nextCursor).toBeTruthy();
    const next = (
      await scopedListBookmarks(
        `?untagged=1&limit=1&cursor=${encodeURIComponent(list.nextCursor!)}`,
      )
    ).page;
    expect(new Set([...list.items, ...next.items].map((item) => item.id))).toEqual(
      new Set([first.id, second.id]),
    );
    const offset = (await scopedListBookmarks('?untagged=true&offset=1&limit=1')).page;
    expect(offset.total).toBe(2);
    expect(offset.items).toHaveLength(1);
    expect(offset.nextCursor).toBeNull();

    const search = (await searchBookmarks('Emptyfilter', { untagged: 'true', limit: '1' })).page!;
    expect(search.nextCursor).toBeTruthy();
    const searchNext = (
      await searchBookmarks('Emptyfilter', {
        untagged: 'true',
        limit: '1',
        cursor: search.nextCursor!,
      })
    ).page!;
    expect(new Set([...search.items, ...searchNext.items].map((item) => item.id))).toEqual(
      new Set([first.id, second.id]),
    );
    const searchOffset = (
      await searchBookmarks('Emptyfilter', { untagged: 'true', offset: '1', limit: '1' })
    ).page!;
    expect(searchOffset.total).toBe(2);
    expect(searchOffset.items).toHaveLength(1);
    expect(searchOffset.nextCursor).toBeNull();
    expect(
      (await searchBookmarks('Emptyfilter', { tag: 'label', untagged: 'true' })).page!.items,
    ).toEqual([]);
    expect(
      (await scopedListBookmarks('?untagged=true&view=archive')).page.items.map((item) => item.id),
    ).toEqual([archived.id]);
    expect(
      (await scopedListBookmarks('?untagged=true&view=trash')).page.items.map((item) => item.id),
    ).toEqual([trash.id]);
    expect(
      (await searchBookmarks('Emptyfilter', { untagged: 'true', view: 'all', offset: '0' })).page!
        .total,
    ).toBe(4);
    expect((await scopedListBookmarks('?untagged=invalid')).response.status).toBe(400);
    expect((await searchBookmarks('Emptyfilter', { untagged: 'invalid' })).response.status).toBe(
      400,
    );
  });
});

describe('direct category bookmark groups', () => {
  it('keeps subtree defaults and separates direct list/search pages with permissions', async () => {
    const root = await createCategory({ name: 'Flat groups', visibility: 'public' });
    const child = await createCategory({
      name: 'Child group',
      parentId: root.id,
      visibility: 'public',
    });
    const direct = await createBookmark({
      title: 'flatgroup direct',
      url: 'https://flat.test/direct',
      categoryId: root.id,
      visibility: 'public',
      tags: ['flatgroup'],
    });
    const nested = await createBookmark({
      title: 'flatgroup child',
      url: 'https://flat.test/child',
      categoryId: child.id,
      visibility: 'public',
      tags: ['flatgroup'],
    });
    await createBookmark({
      title: 'flatgroup private',
      url: 'https://flat.test/private',
      categoryId: root.id,
      visibility: 'private',
    });
    const later = await createBookmark({
      title: 'flatgroup later',
      url: 'https://flat.test/later',
      categoryId: root.id,
      visibility: 'public',
      tags: ['flatgroup'],
    });
    const ids = (page: BookmarkPage) => page.items.map((item) => item.id);
    const all = await listBookmarks(`?category=${root.slug}&tag=flatgroup`);
    expect(ids(all.page)).toEqual(expect.arrayContaining([direct.id, nested.id]));
    const own = await listBookmarks(
      `?category=${root.slug}&categoryOnly=true&tag=flatgroup&offset=0&limit=1`,
    );
    expect(ids(own.page)).toEqual([direct.id]);
    expect(own.page.total).toBe(2);
    const search = await searchBookmarks('flatgroup', {
      category: root.slug,
      categoryOnly: '1',
      tag: 'flatgroup',
    });
    expect(ids(search.page!)).toEqual(expect.arrayContaining([direct.id, later.id]));
    expect(ids(search.page!)).not.toContain(nested.id);

    const response = await apiFetch(`/bookmarks?category=${root.slug}&categoryOnly=true&limit=1`);
    expect(response.status).toBe(200);
    const page = await response.json<BookmarkPage>();
    expect(ids(page)).toEqual([direct.id]);
    expect(page.nextCursor).not.toBeNull();
    const nextResponse = await apiFetch(
      `/bookmarks?category=${root.slug}&categoryOnly=true&limit=1&cursor=${encodeURIComponent(page.nextCursor!)}`,
    );
    const nextPage = await nextResponse.json<BookmarkPage>();
    expect(ids(nextPage)).toEqual([later.id]);
    expect(nextPage.nextCursor).toBeNull();
    expect(
      (await listBookmarks('?category=missing-flatgroup&categoryOnly=true')).page.items,
    ).toEqual([]);
    expect((await listBookmarks(`?category=${root.slug}&categoryOnly=bad`)).response.status).toBe(
      400,
    );

    const privateRoot = await createCategory({ name: 'Hidden flat groups', visibility: 'private' });
    await createBookmark({
      title: 'Hidden flatgroup',
      url: 'https://flat.test/inherited',
      categoryId: privateRoot.id,
      visibility: 'public',
    });
    const hidden = await apiFetch(`/bookmarks?category=${privateRoot.slug}&categoryOnly=true`);
    expect((await hidden.json<BookmarkPage>()).items).toEqual([]);
  });
});
