import { env, exports } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';

import { createCategory, resetDatabase } from './_helpers';

const migration0002 = () => env.TEST_MIGRATIONS.find((item) => item.name.startsWith('0002'))!;
const migration0003 = () => env.TEST_MIGRATIONS.find((item) => item.name.startsWith('0003'))!;
const migration0007 = () => env.TEST_MIGRATIONS.find((item) => item.name.startsWith('0007'))!;

async function restoreDepthTriggers() {
  await env.DB.batch([
    env.DB.prepare('DROP TRIGGER IF EXISTS categories_depth_insert'),
    env.DB.prepare('DROP TRIGGER IF EXISTS categories_depth_update'),
    ...migration0003()
      .queries.filter((query) => query.includes('CREATE TRIGGER categories_depth_'))
      .map((query) => env.DB.prepare(query)),
  ]);
}

async function seedLegacyDeepTree() {
  await env.DB.batch([
    env.DB.prepare('DROP TRIGGER IF EXISTS categories_depth_insert'),
    env.DB.prepare('DROP TRIGGER IF EXISTS categories_depth_update'),
    env.DB.prepare(
      "INSERT INTO categories(id,name,slug,parent_id,visibility,sort_order) VALUES (101,'Root','root',NULL,'public',0),(102,'Private','private',101,'private',4),(103,'Deep','deep',102,'public',0),(104,'Deeper','deeper',103,'public',0),(105,'Sibling','sibling',101,'public',8),(106,'SecretRoot','secret-root',NULL,'private',1),(107,'Child','child',106,'public',0),(108,'Kept','kept',107,'public',0)",
    ),
    env.DB.prepare(
      "INSERT INTO bookmarks(id,title,url,url_normalized,category_id,visibility) VALUES(101,'Kept bookmark','https://kept.example.com','https://kept.example.com',104,'public')",
    ),
  ]);
}

describe('database migrations and query plans', () => {
  beforeEach(async () => {
    await resetDatabase();
    await restoreDepthTriggers();
  });

  it('uses bookmarks_url_normalized_active_idx for active import matching', async () => {
    const plan = await env.DB.prepare(
      `EXPLAIN QUERY PLAN SELECT id FROM bookmarks WHERE deleted_at IS NULL AND url_normalized IN ('https://a.example.com')`,
    ).all<{ detail: string }>();
    expect(
      plan.results.some((row) => row.detail.includes('bookmarks_url_normalized_active_idx')),
    ).toBe(true);
  });

  it('migration 0003 upgrades three/four-level legacy trees while preserving identity, order, and effective privacy', async () => {
    await seedLegacyDeepTree();
    await env.DB.batch(migration0003().queries.map((query) => env.DB.prepare(query)));

    const { results } = await env.DB.prepare(
      'SELECT id,parent_id,visibility,sort_order,slug FROM categories ORDER BY id',
    ).all();
    expect(results.find((row) => row.id === 103)).toMatchObject({
      parent_id: 101,
      visibility: 'private',
      sort_order: 9,
      slug: 'deep',
    });
    expect(results.find((row) => row.id === 104)).toMatchObject({
      parent_id: 101,
      visibility: 'private',
      sort_order: 10,
    });
    expect(results.find((row) => row.id === 108)).toMatchObject({
      parent_id: 106,
      visibility: 'public',
    });
    expect(
      await env.DB.prepare('SELECT category_id FROM bookmarks WHERE id=101').first('category_id'),
    ).toBe(104);

    const publicPage = await (
      await exports.default.fetch('https://example.com/api/v1/bookmarks?offset=0')
    ).json<{ total: number }>();
    expect(publicPage.total).toBe(0);
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM bookmarks_fts WHERE bookmarks_fts MATCH 'Kept'",
      ).first('n'),
    ).toBe(1);
  });

  it('migration 0003 refuses cyclic legacy trees without partial promotion or leftover helper tables', async () => {
    await seedLegacyDeepTree();
    await env.DB.prepare('UPDATE categories SET parent_id=104 WHERE id=101').run();
    await expect(
      env.DB.batch(migration0003().queries.map((query) => env.DB.prepare(query))),
    ).rejects.toThrow('category_hierarchy_invalid');
    expect(
      await env.DB.prepare('SELECT parent_id FROM categories WHERE id=103').first('parent_id'),
    ).toBe(102);
    expect(
      await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE '_category_depth_%'",
      ).first('n'),
    ).toBe(0);
  });

  it('migration 0003 depth triggers guard inserts, moves, and atomic batches independently of API validation', async () => {
    const root = await createCategory({ name: 'Root', visibility: 'public' });
    const child = await createCategory({ name: 'Child', parentId: root.id, visibility: 'public' });
    const other = await createCategory({ name: 'Other', visibility: 'public' });

    await expect(
      env.DB.prepare("INSERT INTO categories(name,slug,parent_id) VALUES('Bad','bad',?)")
        .bind(child.id)
        .run(),
    ).rejects.toThrow('category_depth_limit');
    await expect(
      env.DB.prepare('UPDATE categories SET parent_id=? WHERE id=?').bind(other.id, root.id).run(),
    ).rejects.toThrow('category_depth_limit');
    await expect(
      env.DB.batch([
        env.DB.prepare("UPDATE categories SET name='Changed' WHERE id=?").bind(other.id),
        env.DB.prepare('UPDATE categories SET parent_id=? WHERE id=?').bind(child.id, other.id),
      ]),
    ).rejects.toThrow('category_depth_limit');
    expect(
      await env.DB.prepare('SELECT name FROM categories WHERE id=?').bind(other.id).first('name'),
    ).toBe('Other');
  });

  it('migration 0002 migrates existing rows to private without changing their data', async () => {
    await env.DB.prepare('DROP INDEX IF EXISTS bookmarks_active_category_vis_sort_idx').run();
    await env.DB.prepare('DROP INDEX IF EXISTS bookmarks_active_vis_created_idx').run();
    await env.DB.prepare('DROP INDEX IF EXISTS categories_visibility_parent_idx').run();
    await env.DB.prepare('ALTER TABLE bookmarks DROP COLUMN visibility').run();
    await env.DB.prepare('ALTER TABLE categories DROP COLUMN visibility').run();
    try {
      await env.DB.prepare("INSERT INTO categories (name, slug) VALUES ('Old', 'old')").run();
      await env.DB.prepare(
        "INSERT INTO bookmarks (title, url, url_normalized) VALUES ('Old', 'https://old.example.com', 'https://old.example.com')",
      ).run();
      await env.DB.batch(migration0002().queries.map((query) => env.DB.prepare(query)));

      expect(
        await env.DB.prepare("SELECT visibility FROM categories WHERE slug = 'old'").first(
          'visibility',
        ),
      ).toBe('private');
      expect(await env.DB.prepare('SELECT visibility FROM bookmarks').first('visibility')).toBe(
        'private',
      );
      const publicPage = await (
        await exports.default.fetch('https://example.com/api/v1/bookmarks?offset=0')
      ).json<{ total: number }>();
      expect(publicPage.total).toBe(0);
    } finally {
      await env.DB.batch(migration0007().queries.map((query) => env.DB.prepare(query)));
    }
  });
});
