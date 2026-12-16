import type { Bookmark } from '../../src/shared/api/types';

import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  adminHeaders,
  apiFetch,
  apiJson,
  createBookmark,
  createCategory,
  listBookmarks,
  resetDatabase,
  searchBookmarks,
} from './_helpers';

beforeEach(() => resetDatabase());

afterEach(async () => {
  await env.DB.prepare('DROP TRIGGER IF EXISTS fail_unique').run();
});

describe('bookmarks CRUD & lifecycle', () => {
  it('creates, reads, updates, and soft-deletes a tagged bookmark', async () => {
    const created = await createBookmark({
      title: 'Cloudflare',
      url: 'https://www.cloudflare.com/',
      tags: ['Infra', 'Docs', 'infra'],
    });

    expect(created).toMatchObject({
      title: 'Cloudflare',
      tags: ['Infra', 'Docs'],
      categoryId: null,
      categorySlug: null,
      categoryName: null,
      archivedAt: null,
      deletedAt: null,
    });
    expect(created.sortOrder).toEqual(expect.any(Number));
    expect(created.sortOrder).toBeGreaterThanOrEqual(0);

    const detail = await apiFetch(`/bookmarks/${created.id}`, { headers: adminHeaders });
    expect(detail.status).toBe(200);

    const updated = await apiJson<Bookmark>(`/bookmarks/${created.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ title: 'Cloudflare Docs', tags: ['Platform'] }),
    });
    expect(updated).toMatchObject({ title: 'Cloudflare Docs', tags: ['Platform'] });

    const deleted = await apiFetch(`/bookmarks/${created.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    expect(deleted.status).toBe(204);

    const active = await listBookmarks();
    expect(active.page.items.map((bookmark) => bookmark.id)).not.toContain(created.id);
    const trash = await listBookmarks('?view=trash');
    expect(trash.page.items.map((bookmark) => bookmark.id)).toContain(created.id);
  });

  it('fills a favicon when iconUrl is omitted', async () => {
    const bookmark = await createBookmark({
      title: 'Automatic icon',
      url: 'https://automatic-icon.example.com/path',
    });

    expect(bookmark.iconUrl).toBe(
      'https://www.google.com/s2/favicons?domain=automatic-icon.example.com&sz=64',
    );
  });

  it('validates malformed input, unsafe protocols, control characters, and oversized fields', async () => {
    const malformed = await apiFetch('/bookmarks', {
      method: 'POST',
      headers: adminHeaders,
      body: '{',
    });
    expect(malformed.status).toBe(400);

    const invalidIcon = await apiFetch('/bookmarks', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Invalid Icon',
        url: 'https://invalid-icon.example.com',
        iconUrl: 'not-a-url',
      }),
    });
    expect(invalidIcon.status).toBe(400);

    for (const badUrl of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'file:///etc/passwd',
      'https://example.com\nfoo',
    ]) {
      const badBookmark = await apiFetch('/bookmarks', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ title: 'Bad', url: badUrl }),
      });
      expect(badBookmark.status).toBe(400);

      const badIcon = await apiFetch('/bookmarks', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          title: 'Bad Icon',
          url: 'https://safe.example.com',
          iconUrl: badUrl,
        }),
      });
      expect(badIcon.status).toBe(400);
    }

    const longTitle = await apiFetch('/bookmarks', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ title: 'x'.repeat(201), url: 'https://long-title.example.com' }),
    });
    expect(longTitle.status).toBe(400);

    const longDesc = await apiFetch('/bookmarks', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Valid',
        url: 'https://long-desc.example.com',
        description: 'd'.repeat(2001),
      }),
    });
    expect(longDesc.status).toBe(400);
  });

  it('assigns and updates a category on a bookmark', async () => {
    const category = await createCategory({ name: '工具' });
    const created = await createBookmark({
      title: 'Category write',
      url: 'https://cat-write.example.com',
      categoryId: category.id,
    });
    expect(created.categoryId).toBe(category.id);
    expect(created.categoryName).toBe('工具');
    expect(created.categorySlug).toBe('工具');

    const updated = await apiJson<Bookmark>(`/bookmarks/${created.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ categoryId: null }),
    });
    expect(updated.categoryId).toBeNull();

    const invalid = await apiFetch('/bookmarks', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ title: 'Bad', url: 'https://bad-cat.example.com', categoryId: 99999 }),
    });
    expect(invalid.status).toBe(404);
  });

  it('rejects duplicate active URLs within the same category or uncategorized while allowing cross-category copies', async () => {
    const catA = await createCategory({ name: 'ScopeCatA' });
    const catB = await createCategory({ name: 'ScopeCatB' });

    // 未分类内部去重
    const uncat = await createBookmark({
      title: 'Uncat First',
      url: 'https://duplicate.example.com/path/',
      tags: ['UncatTag'],
    });
    const uncatDup = await apiFetch('/bookmarks', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'Uncat Second',
        url: 'https://DUPLICATE.example.com/path#section',
      }),
    });
    expect(uncatDup.status).toBe(409);

    // 不同分类允许相同 URL 且标签写入互不干扰
    const inA = await createBookmark({
      title: 'In Cat A',
      url: 'https://DUPLICATE.example.com/path#a',
      categoryId: catA.id,
      tags: ['TagA'],
    });
    const inB = await createBookmark({
      title: 'In Cat B',
      url: 'https://duplicate.example.com/path',
      categoryId: catB.id,
      tags: ['TagB'],
    });
    expect(inA.tags).toEqual(['TagA']);
    expect(inB.tags).toEqual(['TagB']);

    const listed = await listBookmarks('?limit=100');
    expect(listed.page.items.map((item) => item.id)).toEqual(
      expect.arrayContaining([uncat.id, inA.id, inB.id]),
    );
    const uncatReloaded = await apiJson<Bookmark>(`/bookmarks/${uncat.id}`, {
      headers: adminHeaders,
    });
    const inAReloaded = await apiJson<Bookmark>(`/bookmarks/${inA.id}`, { headers: adminHeaders });
    expect(uncatReloaded.tags).toEqual(['UncatTag']);
    expect(inAReloaded.tags).toEqual(['TagA']);

    // 同分类内新建冲突
    const inADup = await apiFetch('/bookmarks', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        title: 'In Cat A Dup',
        url: 'https://duplicate.example.com/path/',
        categoryId: catA.id,
      }),
    });
    expect(inADup.status).toBe(409);

    // 编辑切换分类冲突，以及编辑修改 URL 冲突
    const moveConflict = await apiFetch(`/bookmarks/${inB.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ categoryId: catA.id }),
    });
    expect(moveConflict.status).toBe(409);

    const otherInA = await createBookmark({
      title: 'Other In A',
      url: 'https://other-in-a.example.com',
      categoryId: catA.id,
    });
    const urlUpdateConflict = await apiFetch(`/bookmarks/${otherInA.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ url: 'https://duplicate.example.com/path' }),
    });
    expect(urlUpdateConflict.status).toBe(409);

    // 站内搜索原样返回各分类副本
    const search = await searchBookmarks('duplicate.example.com');
    const searchIds = search.page?.items.map((item) => item.id) ?? [];
    expect(searchIds).toEqual(expect.arrayContaining([uncat.id, inA.id, inB.id]));
  });

  it('copies a bookmark to another category or uncategorized, prevents duplicates, and preserves inherited privacy', async () => {
    const publicTarget = await createCategory({ name: 'CopyPublicTarget', visibility: 'public' });
    const privateSourceCat = await createCategory({
      name: 'CopyPrivateSource',
      visibility: 'private',
    });

    const source = await createBookmark({
      title: 'Copy Source',
      url: 'https://copy-source.example.com',
      description: 'Desc',
      categoryId: privateSourceCat.id,
      visibility: 'public',
      tags: ['CopyTag1', 'CopyTag2'],
    });
    expect(source.effectiveVisibility).toBe('private');

    // 复制到公开分类时自动固化 visibility='private' 并保留标签与末尾 sortOrder
    await createBookmark({
      title: 'Existing In Target',
      url: 'https://existing-target.example.com',
      categoryId: publicTarget.id,
    });
    const copiedDto = await apiJson<Bookmark>(
      `/bookmarks/${source.id}/copy`,
      {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ categoryId: publicTarget.id }),
      },
      201,
    );
    expect(copiedDto).toMatchObject({
      title: 'Copy Source',
      url: 'https://copy-source.example.com',
      description: 'Desc',
      categoryId: publicTarget.id,
      visibility: 'private',
      effectiveVisibility: 'private',
      sortOrder: 1,
    });
    expect(copiedDto.tags.toSorted()).toEqual(['CopyTag1', 'CopyTag2']);

    // 同一目标再次复制冲突 409；复制到自身所属分类 400
    expect(
      (
        await apiFetch(`/bookmarks/${source.id}/copy`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ categoryId: publicTarget.id }),
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await apiFetch(`/bookmarks/${source.id}/copy`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ categoryId: privateSourceCat.id }),
        })
      ).status,
    ).toBe(400);

    // 复制到未分类成功
    const copiedUncat = await apiJson<Bookmark>(
      `/bookmarks/${source.id}/copy`,
      {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ categoryId: null }),
      },
      201,
    );
    expect(copiedUncat).toMatchObject({
      categoryId: null,
      visibility: 'private',
    });

    // 目标分类或源书签不存在 → 404
    expect(
      (
        await apiFetch(`/bookmarks/${source.id}/copy`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ categoryId: 999999 }),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await apiFetch('/bookmarks/999999/copy', {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ categoryId: null }),
        })
      ).status,
    ).toBe(404);

    // 归档书签不可复制 → 400
    await apiFetch(`/bookmarks/${copiedDto.id}/archive`, {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(
      (
        await apiFetch(`/bookmarks/${copiedDto.id}/copy`, {
          method: 'POST',
          headers: adminHeaders,
          body: JSON.stringify({ categoryId: null }),
        })
      ).status,
    ).toBe(400);
  });

  it('restores archived and soft-deleted bookmarks and permanently deletes a bookmark', async () => {
    // 1. 从归档恢复
    const toArchive = await createBookmark({
      title: 'Archive Restore',
      url: 'https://archive-restore.example.com',
      tags: ['RestoreTag'],
    });
    const archived = await apiJson<Bookmark>(`/bookmarks/${toArchive.id}/archive`, {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(archived.archivedAt).not.toBeNull();

    const restoredFromArchive = await apiJson<Bookmark>(`/bookmarks/${toArchive.id}/restore`, {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(restoredFromArchive.archivedAt).toBeNull();
    expect(restoredFromArchive.deletedAt).toBeNull();
    expect(restoredFromArchive.tags).toEqual(['RestoreTag']);
    expect((await listBookmarks()).page.items.map((item) => item.id)).toContain(toArchive.id);

    // 2. 从回收站恢复
    const toTrash = await createBookmark({
      title: 'Trash Restore',
      url: 'https://trash-restore.example.com',
    });
    expect(
      (await apiFetch(`/bookmarks/${toTrash.id}`, { method: 'DELETE', headers: adminHeaders }))
        .status,
    ).toBe(204);
    const restoredFromTrash = await apiJson<Bookmark>(`/bookmarks/${toTrash.id}/restore`, {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(restoredFromTrash.deletedAt).toBeNull();
    expect((await listBookmarks()).page.items.map((item) => item.id)).toContain(toTrash.id);

    // 3. 永久删除（仅允许删除回收站内书签，活跃书签直接调用返回 404）
    const doomed = await createBookmark({
      title: 'Permanent Delete',
      url: 'https://permanent-delete.example.com',
    });
    expect(
      (
        await apiFetch(`/bookmarks/${doomed.id}/permanent`, {
          method: 'DELETE',
          headers: adminHeaders,
        })
      ).status,
    ).toBe(404);

    expect(
      (await apiFetch(`/bookmarks/${doomed.id}`, { method: 'DELETE', headers: adminHeaders }))
        .status,
    ).toBe(204);
    const permanent = await apiFetch(`/bookmarks/${doomed.id}/permanent`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    expect(permanent.status).toBe(204);
    expect((await apiFetch(`/bookmarks/${doomed.id}`, { headers: adminHeaders })).status).toBe(404);
    expect((await listBookmarks('?view=all')).page.items.map((item) => item.id)).not.toContain(
      doomed.id,
    );
    expect(
      (
        await apiFetch(`/bookmarks/${doomed.id}/permanent`, {
          method: 'DELETE',
          headers: adminHeaders,
        })
      ).status,
    ).toBe(404);
  });

  it('allows replacing a deleted URL and reports a conflict when restoring the old record', async () => {
    const old = await createBookmark({ title: 'Old', url: 'https://restore-conflict.example.com' });
    await apiFetch(`/bookmarks/${old.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    const replacement = await createBookmark({
      title: 'Replacement',
      url: 'https://restore-conflict.example.com',
    });
    expect(replacement.id).not.toBe(old.id);

    const restore = await apiFetch(`/bookmarks/${old.id}/restore`, {
      method: 'POST',
      headers: adminHeaders,
    });
    expect(restore.status).toBe(409);
  });

  it('rejects updating an archived or soft-deleted bookmark', async () => {
    const target = await createBookmark({
      title: 'Inactive Update Target',
      url: 'https://inactive-update.example.com',
      tags: ['Old'],
    });

    await apiJson<Bookmark>(`/bookmarks/${target.id}/archive`, {
      method: 'POST',
      headers: adminHeaders,
    });
    const archivedEdit = await apiFetch(`/bookmarks/${target.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ title: 'Should Fail', tags: ['New'] }),
    });
    expect(archivedEdit.status).toBe(400);
    expect(await archivedEdit.json()).toMatchObject({ error: { code: 'validation_error' } });

    await apiFetch(`/bookmarks/${target.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    const deletedEdit = await apiFetch(`/bookmarks/${target.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ title: 'Should Also Fail' }),
    });
    expect(deletedEdit.status).toBe(400);
    expect(await deletedEdit.json()).toMatchObject({ error: { code: 'validation_error' } });
  });

  it('maps concurrent database UNIQUE constraint errors during update to 409 conflict', async () => {
    const created = await createBookmark({
      title: 'Unique Target',
      url: 'https://unique-chain.example.com',
    });

    await env.DB.prepare(
      `CREATE TRIGGER fail_unique BEFORE UPDATE ON bookmarks
       BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: bookmarks.url_normalized'); END`,
    ).run();

    const response = await apiFetch(`/bookmarks/${created.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ title: 'Trigger Unique' }),
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'conflict' } });
  });

  it('does not expose the removed bookmarks/tags alias', async () => {
    const response = await apiFetch('/bookmarks/tags', { headers: adminHeaders });
    expect(response.status).toBe(404);
  });
});

describe('bookmark sorting and reorder', () => {
  it('orders bookmarks inside a category by addition order and appends moved bookmarks', async () => {
    const catA = await createCategory({ name: 'SortCatA' });
    const catB = await createCategory({ name: 'SortCatB' });
    const a1 = await createBookmark({
      title: 'A1',
      url: 'https://sort-a1.test',
      categoryId: catA.id,
    });
    const a2 = await createBookmark({
      title: 'A2',
      url: 'https://sort-a2.test',
      categoryId: catA.id,
    });
    const a3 = await createBookmark({
      title: 'A3',
      url: 'https://sort-a3.test',
      categoryId: catA.id,
    });
    const b1 = await createBookmark({
      title: 'B1',
      url: 'https://sort-b1.test',
      categoryId: catB.id,
    });

    expect([a1.sortOrder, a2.sortOrder, a3.sortOrder]).toEqual([0, 1, 2]);
    expect(
      (await listBookmarks(`?category=${catA.slug}&categoryOnly=true`)).page.items.map((i) => i.id),
    ).toEqual([a1.id, a2.id, a3.id]);

    // 编辑标题不改变 sortOrder
    const edited = await apiJson<Bookmark>(`/bookmarks/${a1.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ title: 'A1 Updated', categoryId: catA.id }),
    });
    expect(edited.sortOrder).toBe(0);

    // 移动到新分类后追加到末尾
    const moved = await apiJson<Bookmark>(`/bookmarks/${a2.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ categoryId: catB.id }),
    });
    expect(moved.sortOrder).toBe(1);
    expect(
      (await listBookmarks(`?category=${catB.slug}&categoryOnly=true`)).page.items.map((i) => i.id),
    ).toEqual([b1.id, a2.id]);
  });

  it('validates reorder inputs without partial writes', async () => {
    const cat1 = await createCategory({ name: 'ReorderVal1' });
    const cat2 = await createCategory({ name: 'ReorderVal2' });
    const bm1 = await createBookmark({
      title: 'V1',
      url: 'https://reorder-v1.test',
      categoryId: cat1.id,
    });
    const bm2 = await createBookmark({
      title: 'V2',
      url: 'https://reorder-v2.test',
      categoryId: cat1.id,
    });
    const bmOther = await createBookmark({
      title: 'VO',
      url: 'https://reorder-vo.test',
      categoryId: cat2.id,
    });
    const bmArchived = await createBookmark({
      title: 'VA',
      url: 'https://reorder-va.test',
      categoryId: cat1.id,
    });
    await apiFetch(`/bookmarks/${bmArchived.id}/archive`, {
      method: 'POST',
      headers: adminHeaders,
    });

    const empty = await apiFetch('/bookmarks/reorder', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ ids: [] }),
    });
    expect(empty.status).toBe(400);

    const missing = await apiFetch('/bookmarks/reorder', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ ids: [bm2.id, 999999] }),
    });
    expect(missing.status).toBe(404);

    const mixed = await apiFetch('/bookmarks/reorder', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ ids: [bm1.id, bmOther.id] }),
    });
    expect(mixed.status).toBe(400);

    const archived = await apiFetch('/bookmarks/reorder', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ ids: [bm1.id, bmArchived.id] }),
    });
    expect(archived.status).toBe(400);

    expect(
      (await listBookmarks(`?category=${cat1.slug}&categoryOnly=true`)).page.items.map((i) => i.id),
    ).toEqual([bm1.id, bm2.id]);
  });

  it('reorders bookmarks, preserves pagination slots, and handles D1 parameter boundaries', async () => {
    const cat = await createCategory({ name: 'ReorderSlots' });
    const items = [];
    for (let index = 0; index < 5; index += 1) {
      items.push(
        await createBookmark({
          title: `S${index}`,
          url: `https://slot-${index}.test`,
          categoryId: cat.id,
        }),
      );
    }

    // 仅重排前 3 项，后 2 项位置保持不变
    const partial = await apiFetch('/bookmarks/reorder', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ ids: [items[2].id, items[0].id, items[1].id] }),
    });
    expect(partial.status).toBe(204);

    const page1 = await listBookmarks(`?category=${cat.slug}&categoryOnly=true&limit=3`);
    expect(page1.page.items.map((i) => i.id)).toEqual([items[2].id, items[0].id, items[1].id]);
    expect(page1.page.nextCursor).toBeTruthy();

    const page2 = await listBookmarks(
      `?category=${cat.slug}&categoryOnly=true&limit=3&cursor=${encodeURIComponent(page1.page.nextCursor!)}`,
    );
    expect(page2.page.items.map((i) => i.id)).toEqual([items[3].id, items[4].id]);
    expect(page2.page.nextCursor).toBeNull();

    const offsetPage = await listBookmarks(
      `?category=${cat.slug}&categoryOnly=true&offset=1&limit=2`,
    );
    expect(offsetPage.page.items.map((i) => i.id)).toEqual([items[0].id, items[1].id]);

    // 非法手动排序游标
    const badCursor = btoa(JSON.stringify({ sortOrder: -1, id: 1 }))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '');
    const invalidCursorResp = await apiFetch(
      `/bookmarks?category=${cat.slug}&categoryOnly=true&cursor=${badCursor}`,
      { headers: adminHeaders },
    );
    expect(invalidCursorResp.status).toBe(400);

    // D1 绑定参数边界（35 条 > REORDER_CHUNK_SIZE=30）
    const bulkCat = await createCategory({ name: 'ReorderBulk' });
    const bulk = [];
    for (let index = 0; index < 35; index += 1) {
      bulk.push(
        await createBookmark({
          title: `Bulk${index}`,
          url: `https://bulk-sort-${index}.test`,
          categoryId: bulkCat.id,
        }),
      );
    }
    const reversedIds = bulk.map((item) => item.id).reverse();
    const bulkResp = await apiFetch('/bookmarks/reorder', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ ids: reversedIds }),
    });
    expect(bulkResp.status).toBe(204);
    const fetchedBulk = await listBookmarks(`?category=${bulkCat.slug}&categoryOnly=true&limit=50`);
    expect(fetchedBulk.page.items.map((i) => i.id)).toEqual(reversedIds);
  });
});
