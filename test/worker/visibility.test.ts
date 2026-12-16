import type { BookmarkPage, Category, Tag } from '../../src/shared/api/types';
import type { TransferData } from '../../src/worker/transfer/types';

import { beforeEach, describe, expect, it } from 'vitest';

import {
  adminHeaders,
  apiFetch,
  apiJson,
  createBookmark,
  createCategory,
  resetDatabase,
} from './_helpers';

const write = (path: string, body: unknown, method = 'POST') =>
  apiFetch(path, { method, headers: adminHeaders, body: JSON.stringify(body) });

async function bookmark(name: string, extra: Partial<Parameters<typeof createBookmark>[0]> = {}) {
  return createBookmark({
    title: `Matrix ${name}`,
    url: `https://${name}.example.com`,
    ...extra,
  });
}

async function page(path = '/bookmarks?offset=0', headers?: HeadersInit) {
  const response = await apiFetch(path, { headers });
  expect(response.status).toBe(200);
  expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  return response.json<BookmarkPage>();
}

async function fixture() {
  const open = await createCategory({ name: 'Open' });
  const hidden = await createCategory({ name: 'Hidden', visibility: 'private' });
  const child = await createCategory({ name: 'Child', parentId: hidden.id });
  const grandchild = await createCategory({ name: 'Grandchild', parentId: hidden.id });
  const visible = await bookmark('visible', {
    categoryId: open.id,
    tags: ['Shared'],
  });
  const loose = await bookmark('loose');
  const ownPrivate = await bookmark('own-private', {
    categoryId: open.id,
    visibility: 'private',
    tags: ['Shared', 'Secret'],
  });
  const inherited = await bookmark('inherited', {
    categoryId: grandchild.id,
    tags: ['Secret'],
  });
  const archived = await bookmark('archived', { tags: ['ArchiveOnly'] });
  await write(`/bookmarks/${archived.id}/archive`, {});
  const trash = await bookmark('trash', { tags: ['TrashOnly'] });
  await apiFetch(`/bookmarks/${trash.id}`, { method: 'DELETE', headers: adminHeaders });
  await write('/tags', { name: 'Empty' });
  return {
    open,
    hidden,
    child,
    grandchild,
    visible,
    loose,
    ownPrivate,
    inherited,
    archived,
    trash,
  };
}

describe('mixed visibility & canonical auth matrix', () => {
  beforeEach(() => resetDatabase());

  it('filters lists, search, both pagination modes and private details for guests', async () => {
    const f = await fixture();
    for (const path of ['/bookmarks?offset=0', '/bookmarks/search?q=Matrix&offset=0']) {
      const result = await page(path);
      expect(result.total).toBe(2);
      expect(result.items.map((item) => item.id).sort()).toEqual([f.visible.id, f.loose.id].sort());
    }
    for (const path of ['/bookmarks?', '/bookmarks/search?q=Matrix&']) {
      const first = await page(`${path}limit=1`);
      expect(first.items).toHaveLength(1);
      expect(first.nextCursor).toBeTruthy();
      const second = await page(`${path}limit=1&cursor=${encodeURIComponent(first.nextCursor!)}`);
      expect(second.items).toHaveLength(1);
      expect(second.nextCursor).toBeNull();
      expect(first.items[0].id).not.toBe(second.items[0].id);
    }
    for (const id of [f.ownPrivate.id, f.inherited.id, f.archived.id, f.trash.id, 99999]) {
      const response = await apiFetch(`/bookmarks/${id}`);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({
        error: { code: 'not_found' },
      });
    }
    expect((await apiFetch(`/bookmarks/${f.visible.id}`)).status).toBe(200);
  });

  it('filters category trees, direct counts, and tags for guests', async () => {
    const f = await fixture();
    const categories = await apiJson<Category[]>('/categories');
    expect(categories).toHaveLength(2);
    expect(categories.find((item) => item.id === f.open.id)).toMatchObject({
      id: f.open.id,
      bookmarkCount: 1,
      effectiveVisibility: 'public',
    });

    const tags = await apiJson<Tag[]>('/tags');
    expect(tags.map((tag) => [tag.name, tag.bookmarkCount])).toEqual([['Shared', 1]]);

    for (const [filter, expected] of [
      ['category=open', [f.visible.id]],
      ['category=hidden', []],
      ['category=child', []],
      ['category=uncategorized', [f.loose.id]],
      ['untagged=true', [f.loose.id]],
      ['tag=secret', []],
      ['tag=shared', [f.visible.id]],
    ] as const) {
      for (const prefix of ['/bookmarks?', '/bookmarks/search?q=Matrix&']) {
        const result = await page(`${prefix}${filter}&offset=0`);
        expect(result.items.map((item) => item.id).sort()).toEqual([...expected].sort());
        expect(result.total).toBe(expected.length);
      }
    }
  });

  it('allows Cookie and Bearer administrators to read private and inactive records', async () => {
    const f = await fixture();
    const login = await write('/auth/login', { password: 'dev-password' });
    const cookie = login.headers.get('Set-Cookie')!.split(';')[0];
    for (const headers of [adminHeaders, { Cookie: cookie }]) {
      expect((await page('/bookmarks?view=all&offset=0', headers)).total).toBe(6);
      const response = await apiFetch(`/bookmarks/${f.inherited.id}`, { headers });
      expect(await response.json()).toMatchObject({
        visibility: 'public',
        effectiveVisibility: 'private',
      });
      expect((await apiFetch(`/bookmarks/${f.trash.id}`, { headers })).status).toBe(200);
    }
    expect((await page('/bookmarks?offset=0', { Cookie: 'nav_session=expired' })).total).toBe(2);
    expect(
      (await apiFetch('/bookmarks', { headers: { Authorization: 'Bearer invalid' } })).status,
    ).toBe(401);
  });

  it('keeps management endpoints and non-active views authenticated while exposing minimal public settings', async () => {
    for (const path of [
      '/admin/stats',
      '/settings',
      '/transfer/export?format=json',
      '/transfer/export/prepare?format=json',
      '/bookmarks/metadata?url=https://example.com',
      '/bookmarks/favicon?url=https://example.com',
      '/auth/me',
    ]) {
      expect((await apiFetch(path)).status).toBe(401);
    }
    for (const view of ['all', 'archive', 'trash']) {
      for (const prefix of ['/bookmarks?', '/bookmarks/search?q=Matrix&']) {
        expect((await apiFetch(`${prefix}view=${view}`)).status).toBe(401);
      }
    }
    for (const [path, method] of [
      ['/bookmarks', 'POST'],
      ['/bookmarks/reorder', 'POST'],
      ['/bookmarks/1', 'PUT'],
      ['/bookmarks/1', 'DELETE'],
      ['/bookmarks/1/copy', 'POST'],
      ['/bookmarks/1/archive', 'POST'],
      ['/bookmarks/1/restore', 'POST'],
      ['/bookmarks/1/permanent', 'DELETE'],
      ['/categories', 'POST'],
      ['/categories/1', 'PUT'],
      ['/categories/1', 'DELETE'],
      ['/categories/reorder', 'POST'],
      ['/tags', 'POST'],
      ['/tags/1', 'PUT'],
      ['/tags/1', 'DELETE'],
      ['/tags/1/merge', 'POST'],
      ['/settings', 'PUT'],
      ['/transfer/import?format=json', 'POST'],
    ]) {
      expect((await apiFetch(path, { method })).status).toBe(401);
    }

    const config = await apiJson<Record<string, unknown>>('/settings/public');
    expect(Object.keys(config).sort()).toEqual([
      'backgroundImageEnabled',
      'backgroundImageUrl',
      'defaultEngineId',
      'searchEngines',
    ]);
  });

  it('honors creation defaults and retains explicit privacy through unrelated updates', async () => {
    const old = await bookmark('old');
    expect(old.visibility).toBe('public');
    await write(
      '/settings',
      { defaultCategoryVisibility: 'private', defaultBookmarkVisibility: 'private' },
      'PUT',
    );
    expect((await createCategory({ name: 'Default' })).visibility).toBe('private');
    const created = await bookmark('default');
    expect(created.visibility).toBe('private');
    expect((await bookmark('override', { visibility: 'public' })).visibility).toBe('public');
    const updated = await write(`/bookmarks/${created.id}`, { title: 'Renamed' }, 'PUT');
    expect(await updated.json()).toMatchObject({ visibility: 'private' });
    expect((await apiFetch(`/bookmarks/${old.id}`)).status).toBe(200);
    expect((await write('/settings', { defaultCategoryVisibility: 'invalid' }, 'PUT')).status).toBe(
      400,
    );
    expect((await write('/categories', { name: 'Invalid', visibility: 'invalid' })).status).toBe(
      400,
    );
    expect((await write(`/bookmarks/${old.id}`, { visibility: 'invalid' }, 'PUT')).status).toBe(
      400,
    );
  });

  it('recalculates inherited privacy on moving and never rewrites descendant explicit settings', async () => {
    const hidden = await createCategory({ name: 'Private', visibility: 'private' });
    const child = await createCategory({ name: 'Child', parentId: hidden.id });
    const inherited = await bookmark('inherited', { categoryId: child.id });
    const explicit = await bookmark('explicit', { categoryId: child.id, visibility: 'private' });
    await write(`/categories/${hidden.id}`, { visibility: 'public' }, 'PUT');
    expect((await apiFetch(`/bookmarks/${inherited.id}`)).status).toBe(200);
    expect((await apiFetch(`/bookmarks/${explicit.id}`)).status).toBe(404);
    await write(`/categories/${hidden.id}`, { visibility: 'private' }, 'PUT');
    expect((await apiFetch(`/bookmarks/${inherited.id}`)).status).toBe(404);
    await write(`/categories/${child.id}`, { parentId: null }, 'PUT');
    expect((await apiFetch(`/bookmarks/${inherited.id}`)).status).toBe(200);
    await write(`/bookmarks/${inherited.id}`, { categoryId: hidden.id }, 'PUT');
    expect((await apiFetch(`/bookmarks/${inherited.id}`)).status).toBe(404);
  });

  it('hides formerly inherited bookmarks from guests after deleting their private parent category', async () => {
    const hidden = await createCategory({ name: 'Private', visibility: 'private' });
    const child = await createCategory({ name: 'Child', parentId: hidden.id });
    const direct = await bookmark('direct', { categoryId: hidden.id });
    const nested = await bookmark('nested', { categoryId: child.id });
    expect(
      (await apiFetch(`/categories/${hidden.id}`, { method: 'DELETE', headers: adminHeaders }))
        .status,
    ).toBe(204);
    expect((await apiFetch(`/bookmarks/${nested.id}`)).status).toBe(404);
    expect((await apiFetch(`/bookmarks/${direct.id}`)).status).toBe(404);
  });

  it('exports and restores v2 explicit permissions and keeps legacy/HTML imports private', async () => {
    const hidden = await createCategory({ name: 'Secret', visibility: 'private' });
    await bookmark('private-child', { categoryId: hidden.id });
    await bookmark('public');
    const exported = await apiJson<TransferData>('/transfer/export?format=json', {
      headers: adminHeaders,
    });
    expect(exported.version).toBe(2);
    expect(exported.categories?.find((item) => item.slug === 'secret')?.visibility).toBe('private');
    expect(
      exported.bookmarks.find((item) => item.title === 'Matrix private-child')?.visibility,
    ).toBe('public');

    await resetDatabase();
    expect((await write('/transfer/import?format=json', exported)).status).toBe(200);
    expect((await page()).items.map((item) => item.title)).toEqual(['Matrix public']);

    const legacy = {
      version: 1,
      bookmarks: [{ title: 'Legacy', url: 'https://legacy.example.com', categorySlug: 'legacy' }],
      categories: [{ name: 'Legacy', slug: 'legacy' }],
    };
    expect((await write('/transfer/import?format=json', legacy)).status).toBe(200);
    const all = await page('/bookmarks?view=all&offset=0', adminHeaders);
    expect(all.items.find((item) => item.title === 'Legacy')?.visibility).toBe('private');
    expect((await page()).total).toBe(1);

    const htmlImported = await apiFetch('/transfer/import?format=html', {
      method: 'POST',
      headers: { ...adminHeaders, 'Content-Type': 'text/html' },
      body: `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
<DT><H3>Imported</H3>
<DL><p>
<DT><A HREF="https://html-vis.example.com">HTML</A>
</DL><p>
</DL><p>`,
    });
    expect(htmlImported.status).toBe(200);
    expect((await page()).total).toBe(1);
    const afterHtml = await page('/bookmarks?view=all&offset=0', adminHeaders);
    expect(afterHtml.items.find((item) => item.title === 'HTML')?.visibility).toBe('private');
  });

  it('preserves existing permissions on legacy updates and rejects invalid visibility values', async () => {
    const hidden = await createCategory({ name: 'Hidden', visibility: 'private' });
    const b = await bookmark('existing', { categoryId: hidden.id });
    const legacyPrivate = await bookmark('legacy-private', { visibility: 'private' });
    const legacy = {
      version: 1,
      categories: [{ name: 'Hidden', slug: hidden.slug }],
      bookmarks: [
        { title: 'Updated', url: b.url, categorySlug: hidden.slug },
        { title: 'Updated Private', url: legacyPrivate.url },
      ],
    };
    expect((await write('/transfer/import?format=json&strategy=update', legacy)).status).toBe(200);
    expect((await apiFetch(`/bookmarks/${b.id}`)).status).toBe(404);
    expect((await apiFetch(`/bookmarks/${legacyPrivate.id}`)).status).toBe(404);
    expect(await apiJson(`/bookmarks/${b.id}`, { headers: adminHeaders })).toMatchObject({
      title: 'Updated',
      categoryId: hidden.id,
      visibility: 'public',
      effectiveVisibility: 'private',
    });
    expect(
      await apiJson(`/bookmarks/${legacyPrivate.id}`, { headers: adminHeaders }),
    ).toMatchObject({
      title: 'Updated Private',
      categoryId: null,
      visibility: 'private',
      effectiveVisibility: 'private',
    });
    expect(
      (
        await write('/transfer/import?format=json', {
          version: 2,
          bookmarks: [{ url: 'https://invalid.example.com', visibility: 'invalid' }],
        })
      ).status,
    ).toBe(400);
  });
});
