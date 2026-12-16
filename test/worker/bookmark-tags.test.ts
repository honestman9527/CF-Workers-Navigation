import { env } from 'cloudflare:workers';
import { drizzle } from 'drizzle-orm/d1';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { withBookmarkTagWrites } from '../../src/worker/services/bookmark-tags';
import { resetDatabase } from './_helpers';

async function seedBookmarks(count: number): Promise<number[]> {
  const { results } = await env.DB.prepare(
    `WITH RECURSIVE numbers(n) AS (
      SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < ?
    )
    INSERT INTO bookmarks (title, url, url_normalized)
    SELECT 'Bookmark ' || n, 'https://tags-' || n || '.example.com',
      'https://tags-' || n || '.example.com' FROM numbers
    RETURNING id`,
  )
    .bind(count)
    .all<{ id: number }>();
  return results.map((row) => row.id);
}

async function readTags(bookmarkId: number): Promise<string[]> {
  const { results } = await env.DB.prepare(
    `SELECT t.name FROM tags t
    INNER JOIN bookmark_tags bt ON bt.tag_id = t.id
    WHERE bt.bookmark_id = ? ORDER BY t.name`,
  )
    .bind(bookmarkId)
    .all<{ name: string }>();
  return results.map((row) => row.name);
}

function createBudgetCheckedDb() {
  return drizzle(env.DB, {
    logger: {
      logQuery(_query, params) {
        if (params.length > 100) throw new Error('D1 parameter budget exceeded');
      },
    },
  });
}

describe('bookmark tag writes', () => {
  beforeEach(() => resetDatabase());

  afterEach(async () => {
    await env.DB.prepare('DROP TRIGGER IF EXISTS fail_tag_insert').run();
  });

  it('retains omitted tags, clears empty tags, and shares normalization and the 30-tag limit', async () => {
    const ids = await seedBookmarks(4);
    const db = createBudgetCheckedDb();
    await withBookmarkTagWrites(db, (replace) =>
      replace(ids.map((bookmarkId) => ({ bookmarkId, names: ['Existing'] }))),
    );
    const result = await withBookmarkTagWrites(db, async (replace) => {
      await replace([
        { bookmarkId: ids[0], names: undefined },
        { bookmarkId: ids[1], names: [] },
        {
          bookmarkId: ids[2],
          names: [' Docs ', 'docs', '', '!!!', ...Array.from({ length: 35 }, (_, i) => `Tag ${i}`)],
        },
        { bookmarkId: ids[3], names: ['EXISTING'] },
      ]);
      return 'saved';
    });

    expect(result).toBe('saved');
    expect(await readTags(ids[0])).toEqual(['Existing']);
    expect(await readTags(ids[1])).toEqual([]);
    const normalized = await readTags(ids[2]);
    expect(normalized).toHaveLength(30);
    expect(normalized).toContain('Docs');
    expect(normalized).toContain('Tag 28');
    expect(normalized).not.toContain('Tag 29');
    expect(await readTags(ids[3])).toEqual(['Existing']);
  });

  it('uses the last provided replacement for repeated IDs and the first name for a shared slug', async () => {
    const [first, second] = await seedBookmarks(2);
    const db = createBudgetCheckedDb();
    await withBookmarkTagWrites(db, async (replace) => {
      await replace([
        { bookmarkId: first, names: ['Old'] },
        { bookmarkId: second, names: ['Shared'] },
      ]);
      await replace([
        { bookmarkId: first, names: ['SHARED'] },
        { bookmarkId: first, names: undefined },
      ]);
    });
    expect(await readTags(first)).toEqual(['Shared']);
    expect(await readTags(second)).toEqual(['Shared']);
  });

  it('replaces tags for more than 100 bookmarks in one call within every statement budget', async () => {
    const ids = await seedBookmarks(215);
    const db = createBudgetCheckedDb();
    const entries = ids.map((bookmarkId) => ({
      bookmarkId,
      names: ['Shared', `Unique ${bookmarkId}`],
    }));
    await withBookmarkTagWrites(db, (replace) => replace(entries));
    await withBookmarkTagWrites(db, (replace) =>
      replace(entries.map((entry) => ({ ...entry, names: ['Replacement'] }))),
    );

    const { results } = await env.DB.prepare(
      `SELECT bt.bookmark_id, t.name FROM bookmark_tags bt
      INNER JOIN tags t ON t.id = bt.tag_id`,
    ).all<{ bookmark_id: number; name: string }>();
    expect(results).toHaveLength(215);
    expect(new Set(results.map((row) => row.bookmark_id))).toEqual(new Set(ids));
    expect(results.every((row) => row.name === 'Replacement')).toBe(true);
  });

  it('drains pending tags for committed bookmarks before propagating an operation failure', async () => {
    const [bookmarkId] = await seedBookmarks(1);
    const db = createBudgetCheckedDb();
    const failure = new Error('Next bookmark batch failed');
    await expect(
      withBookmarkTagWrites(db, async (replace) => {
        await replace([{ bookmarkId, names: ['Committed'] }]);
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(await readTags(bookmarkId)).toEqual(['Committed']);
  });

  it.each(['cleanup', 'buffer-full'] as const)(
    'propagates a tag failure during %s without retrying',
    async (phase) => {
      const ids = await seedBookmarks(101);
      await env.DB.prepare(
        `CREATE TRIGGER fail_tag_insert BEFORE INSERT ON tags
         BEGIN SELECT RAISE(ABORT, 'injected tag failure'); END`,
      ).run();

      const db = createBudgetCheckedDb();
      let flushes = 0;
      await expect(
        withBookmarkTagWrites(
          db,
          async (replace) => {
            await replace(
              ids.slice(0, 100).map((bookmarkId) => ({ bookmarkId, names: ['Pending'] })),
            );
            if (phase === 'buffer-full') await replace([{ bookmarkId: ids[100], names: ['Next'] }]);
          },
          () => {
            flushes += 1;
          },
        ),
      ).rejects.toThrow();

      expect(flushes).toBe(1);
      expect(
        await env.DB.prepare('SELECT COUNT(*) AS count FROM bookmark_tags').first('count'),
      ).toBe(0);
    },
  );

  it('preserves both the operation and cleanup failures', async () => {
    const [bookmarkId] = await seedBookmarks(1);
    await env.DB.prepare(
      `CREATE TRIGGER fail_tag_insert BEFORE INSERT ON tags
       BEGIN SELECT RAISE(ABORT, 'injected tag failure'); END`,
    ).run();

    const db = createBudgetCheckedDb();
    const operationError = new Error('Bookmark insert failed');
    const promise = withBookmarkTagWrites(db, async (replace) => {
      await replace([{ bookmarkId, names: ['Pending'] }]);
      throw operationError;
    });
    await expect(promise).rejects.toBeInstanceOf(AggregateError);
    await expect(promise).rejects.toMatchObject({
      errors: [operationError, expect.any(Error)],
      cause: operationError,
    });
  });
});
