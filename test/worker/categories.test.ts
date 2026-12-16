import type { Bookmark, Category } from '../../src/shared/api/types';

import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  adminHeaders,
  apiFetch,
  apiJson,
  createBookmark,
  createCategory,
  listCategories,
  resetDatabase,
} from './_helpers';

describe('categories api', () => {
  beforeEach(() => resetDatabase());

  afterEach(async () => {
    await env.DB.prepare('DROP TRIGGER IF EXISTS concurrent_category_change').run();
  });

  it('creates a nested category tree with counts', async () => {
    const work = await createCategory({ name: '工作', icon: 'Folder' });
    const frontend = await createCategory({ name: '前端', parentId: work.id });
    const backend = await createCategory({ name: '后端', parentId: work.id });
    expect(frontend.parentId).toBe(work.id);
    expect(frontend.slug).toBe('前端');

    await createBookmark({
      title: 'React',
      url: 'https://react-cat.example.com',
      categoryId: frontend.id,
      tags: ['框架'],
    });
    await createBookmark({
      title: 'Work home',
      url: 'https://work-cat.example.com',
      categoryId: work.id,
    });

    const categories = await listCategories();
    const match = (category: Category) => categories.find((item) => item.id === category.id);
    expect(match(work)?.bookmarkCount).toBe(1);
    expect(match(frontend)?.bookmarkCount).toBe(1);
    expect(match(backend)?.bookmarkCount).toBe(0);
  });

  it('rejects duplicate names, reserved slugs, missing parents, and malformed names', async () => {
    await createCategory({ name: '重名检查' });
    const duplicate = await apiFetch('/categories', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: '重名检查' }),
    });
    expect(duplicate.status).toBe(409);

    for (const badName of ['uncategorized', '   ', '---']) {
      const invalid = await apiFetch('/categories', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ name: badName }),
      });
      expect(invalid.status).toBe(400);
    }

    const missingParent = await apiFetch('/categories', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: '孤儿', parentId: 9999 }),
    });
    expect(missingParent.status).toBe(404);
  });

  it('renames and prevents moving a category into its own subtree', async () => {
    const root = await createCategory({ name: 'Root' });
    const child = await createCategory({ name: 'Child', parentId: root.id });
    const grandchild = await createCategory({ name: 'Grandchild' });

    const renamedBody = await apiJson<Category>(`/categories/${child.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Child Renamed', icon: 'Star' }),
    });
    expect(renamedBody.name).toBe('Child Renamed');
    expect(renamedBody.slug).toBe('child-renamed');
    expect(renamedBody.icon).toBe('Star');

    // 移到自身 → 400
    const selfMove = await apiFetch(`/categories/${root.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ parentId: root.id }),
    });
    expect(selfMove.status).toBe(400);

    // 把 grandchild 的父级设为 root（合法）
    const okMove = await apiFetch(`/categories/${grandchild.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ parentId: root.id }),
    });
    expect(okMove.status).toBe(200);

    // 把 root 移入 grandchild → 循环，400
    const cycleMove = await apiFetch(`/categories/${root.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ parentId: grandchild.id }),
    });
    expect(cycleMove.status).toBe(400);
  });

  it('enforces the two-level category depth limit on create and move', async () => {
    const root = await createCategory({ name: 'Root', visibility: 'public' });
    const child = await createCategory({ name: 'Child', parentId: root.id, visibility: 'public' });
    const other = await createCategory({ name: 'Other', visibility: 'public' });

    for (const [path, body, method] of [
      ['/categories', { name: 'Too deep', parentId: child.id }, 'POST'],
      [`/categories/${other.id}`, { parentId: child.id }, 'PUT'],
      [`/categories/${root.id}`, { parentId: other.id }, 'PUT'],
    ] as const) {
      const response = await apiFetch(path, {
        method,
        headers: adminHeaders,
        body: JSON.stringify(body),
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { code: 'validation_error' },
      });
    }

    const categories = await listCategories();
    expect(categories.find((item) => item.id === root.id)?.parentId).toBeNull();

    const validMove = await apiFetch(`/categories/${child.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ parentId: other.id }),
    });
    expect(validMove.status).toBe(200);
    expect((await validMove.json<Category>()).parentId).toBe(other.id);
  });

  it('maps a concurrent database depth conflict during a write to validation_error', async () => {
    await env.DB.prepare(
      "CREATE TRIGGER concurrent_category_change BEFORE INSERT ON categories WHEN NEW.slug='race' BEGIN SELECT RAISE(ABORT, 'category_depth_limit'); END",
    ).run();

    const response = await apiFetch('/categories', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ name: 'Race' }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: 'validation_error' },
    });
  });

  it('protects the built-in common category from deletion and demotion while allowing edits and children', async () => {
    const list = await listCategories();
    const common = list.find((item) => item.systemKey === 'common');
    expect(common).toMatchObject({
      name: '常用',
      slug: 'common',
      icon: 'Star',
      parentId: null,
      visibility: 'public',
      systemKey: 'common',
    });

    const otherRoot = await createCategory({ name: '其他一级' });

    const deleteResp = await apiFetch(`/categories/${common!.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    expect(deleteResp.status).toBe(400);

    const demoteResp = await apiFetch(`/categories/${common!.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ parentId: otherRoot.id }),
    });
    expect(demoteResp.status).toBe(400);

    // 直接通过 SQL 删除或降级同样会被数据库触发器拒绝
    await expect(
      env.DB.prepare('DELETE FROM categories WHERE id = ?').bind(common!.id).run(),
    ).rejects.toThrow(/system_category_protected/);
    await expect(
      env.DB.prepare('UPDATE categories SET parent_id = ? WHERE id = ?')
        .bind(otherRoot.id, common!.id)
        .run(),
    ).rejects.toThrow(/system_category_protected/);

    // 允许改名、换图标、改权限以及挂二级子分类
    const child = await createCategory({ name: '高频开发', parentId: common!.id });
    expect(child.parentId).toBe(common!.id);

    const renamed = await apiJson<Category>(`/categories/${common!.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ name: '我的常用', icon: 'Heart', visibility: 'private' }),
    });
    expect(renamed).toMatchObject({
      name: '我的常用',
      icon: 'Heart',
      visibility: 'private',
      systemKey: 'common',
    });
  });

  it('reparents children and unassigns bookmarks when deleting a category, trashing uncategorized URL collisions while preserving privacy', async () => {
    const parent = await createCategory({ name: '父私有', visibility: 'private' });
    const borrowed = await createCategory({ name: '子', parentId: parent.id });
    await createBookmark({
      title: 'Existing Uncategorized',
      url: 'https://collision-cat-delete.example.com',
    });
    const colliding = await createBookmark({
      title: 'Colliding In Private Cat',
      url: 'https://collision-cat-delete.example.com',
      categoryId: parent.id,
      visibility: 'public',
    });
    const clean = await createBookmark({
      title: 'Clean In Private Cat',
      url: 'https://in-cat-delete.example.com',
      categoryId: parent.id,
      visibility: 'public',
    });

    const deleted = await apiFetch(`/categories/${parent.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });
    expect(deleted.status).toBe(204);

    const categories = await listCategories();
    expect(categories.find((item) => item.id === parent.id)).toBeUndefined();
    expect(categories.find((item) => item.id === borrowed.id)).toMatchObject({
      parentId: null,
      visibility: 'private',
    });

    const cleanDetail = await apiJson<Bookmark>(`/bookmarks/${clean.id}`, {
      headers: adminHeaders,
    });
    expect(cleanDetail).toMatchObject({
      categoryId: null,
      visibility: 'private',
      deletedAt: null,
    });

    const collidingDetail = await apiJson<Bookmark>(`/bookmarks/${colliding.id}`, {
      headers: adminHeaders,
    });
    expect(collidingDetail.categoryId).toBeNull();
    expect(collidingDetail.visibility).toBe('private');
    expect(collidingDetail.deletedAt).not.toBeNull();
  });

  it('reorders siblings and rejects mixed-parent lists', async () => {
    const root = await createCategory({ name: 'Sort Root' });
    const first = await createCategory({ name: 'A', parentId: root.id });
    const second = await createCategory({ name: 'B', parentId: root.id });
    const other = await createCategory({ name: 'C' });

    const reordered = await apiFetch('/categories/reorder', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ ids: [second.id, first.id] }),
    });
    expect(reordered.status).toBe(204);

    const categories = await listCategories();
    const orderA = categories.find((item) => item.id === first.id)?.sortOrder;
    const orderB = categories.find((item) => item.id === second.id)?.sortOrder;
    expect(orderA).toBeGreaterThanOrEqual(0);
    expect(orderB).toBe(0);
    expect(orderA).toBeGreaterThan(orderB!);

    const mixed = await apiFetch('/categories/reorder', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ ids: [first.id, other.id] }),
    });
    expect(mixed.status).toBe(400);
  });

  it.each([100, 101, 500])('reorders %i siblings across D1 parameter boundaries', async (size) => {
    const statements = Array.from({ length: size }, (_, index) =>
      env.DB.prepare('INSERT INTO categories (name, slug) VALUES (?, ?)').bind(
        `Boundary ${index}`,
        `boundary-${size}-${index}`,
      ),
    );
    await env.DB.batch(statements);

    const initial = (await listCategories())
      .filter((item) => item.slug.startsWith(`boundary-${size}-`))
      .sort((a, b) => a.id - b.id);
    const ids = initial.map((item) => item.id).reverse();

    const response = await apiFetch('/categories/reorder', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ ids }),
    });
    expect(response.status).toBe(204);

    const orderedIds = () =>
      listCategories().then((items) =>
        items
          .filter((item) => item.slug.startsWith(`boundary-${size}-`))
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((item) => item.id),
      );
    expect(await orderedIds()).toEqual(ids);

    const invalid = await apiFetch('/categories/reorder', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ ids: [...ids, 999999] }),
    });
    expect(invalid.status).toBe(size === 500 ? 400 : 404);
    expect(await orderedIds()).toEqual(ids);
  });
});
