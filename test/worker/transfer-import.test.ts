import type { Bookmark, ImportSummary } from '../../src/shared/api/types';

import { env } from 'cloudflare:workers';
import { drizzle } from 'drizzle-orm/d1';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import app from '../../src/worker/app';
import { importTransferData } from '../../src/worker/services/transfer';
import { parseJson } from '../../src/worker/transfer/json';
import {
  adminHeaders,
  apiFetch,
  apiJson,
  authOnlyHeaders,
  createBookmark,
  createCategory,
  listBookmarks,
  listCategories,
  listTags,
  resetDatabase,
} from './_helpers';

const htmlFixture = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
    <DT><H3>开发工具</H3>
    <DL><p>
        <DT><A HREF="https://transfer-github.example.com" ADD_DATE="1700000000">GitHub</A>
        <DD>Where the world builds software
        <DT><H3>前端</H3>
        <DL><p>
            <DT><A HREF="https://transfer-react.example.com">React</A>
        </DL><p>
    </DL><p>
</DL><p>`;

function observeDb() {
  const queries: Array<{ query: string; params: unknown[] }> = [];
  const db = drizzle(env.DB, {
    logger: {
      logQuery(query, params) {
        if (params.length > 100) {
          throw new Error(`D1 parameter budget exceeded: ${params.length}`);
        }
        queries.push({ query, params });
      },
    },
  });
  return { db, queries };
}

describe('transfer import api', () => {
  beforeEach(() => resetDatabase());

  afterEach(async () => {
    vi.restoreAllMocks();
    await env.DB.batch([
      env.DB.prepare('DROP TRIGGER IF EXISTS fail_retry_batch'),
      env.DB.prepare('DROP TRIGGER IF EXISTS fail_bookmark_batch'),
      env.DB.prepare('DROP TRIGGER IF EXISTS fail_tag_cleanup'),
    ]);
  });

  it('imports html folders as a category tree without tags', async () => {
    const summary = await apiJson<ImportSummary>('/transfer/import?format=html&strategy=skip', {
      method: 'POST',
      headers: { ...authOnlyHeaders, 'Content-Type': 'text/html' },
      body: htmlFixture,
    });
    expect(summary.bookmarksCreated).toBe(2);

    const cats = await listCategories();
    const dev = cats.find((item) => item.name === '开发工具');
    const frontend = cats.find((item) => item.name === '前端');
    expect(dev).toBeDefined();
    expect(frontend?.parentId).toBe(dev?.id);

    const { page } = await listBookmarks('?view=all');
    const github = page.items.find((bookmark) => bookmark.url.includes('github'));
    const react = page.items.find((bookmark) => bookmark.url.includes('react'));
    expect(github?.tags).toEqual([]);
    expect(github?.categorySlug).toBe(dev?.slug);
    expect(react?.tags).toEqual([]);
    expect(react?.categorySlug).toBe(frontend?.slug);
  });

  it('skips duplicate urls and updates tags on repeated imports', async () => {
    const payload = JSON.stringify({
      version: 1,
      bookmarks: [{ title: 'One', url: 'https://duplicate.example.com', tags: ['one'] }],
    });
    const first = await apiJson<ImportSummary>('/transfer/import?format=json&strategy=skip', {
      method: 'POST',
      headers: adminHeaders,
      body: payload,
    });
    expect(first.bookmarksCreated).toBe(1);

    const second = await apiJson<ImportSummary>('/transfer/import?format=json&strategy=update', {
      method: 'POST',
      headers: adminHeaders,
      body: payload.replace('one', 'updated'),
    });
    expect(second.bookmarksUpdated).toBe(1);
    const { page } = await listBookmarks('?view=all');
    expect(page.items[0]?.tags).toEqual(['updated']);
  });

  it('imports backups larger than one D1 insert batch and one tag statement', async () => {
    const bookmarks = Array.from({ length: 25 }, (_, index) => ({
      title: `Batch import ${index}`,
      url: `https://batch-import-${index}.example.com`,
      tags: ['batch'],
    }));
    const batchSummary = await apiJson<ImportSummary>(
      '/transfer/import?format=json&strategy=skip',
      {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({ version: 1, bookmarks }),
      },
    );
    expect(batchSummary).toMatchObject({
      bookmarksCreated: 25,
      bookmarksSkipped: 0,
      bookmarksUpdated: 0,
    });

    const taggedBookmarks = Array.from({ length: 4 }, (_, index) => ({
      title: `Many tags ${index}`,
      url: `https://many-tags-${index}.example.com`,
      tags: Array.from({ length: 30 }, (_, tag) => `Tag ${index}-${tag}`),
    }));
    const tagSummary = await apiJson<ImportSummary>('/transfer/import?format=json&strategy=skip', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ version: 1, bookmarks: taggedBookmarks }),
    });
    expect(tagSummary.bookmarksCreated).toBe(4);
    const tags = await listTags();
    expect(tags.filter((tag) => /^Tag [0-3]-\d+$/.test(tag.name))).toHaveLength(120);
  });

  it('retries a partial database failure without duplicating already imported rows', async () => {
    const payload = JSON.stringify({
      version: 2,
      bookmarks: Array.from({ length: 13 }, (_, index) => ({
        title: `Retry import ${index}`,
        url: `https://retry-import-${index}.example.com`,
        tags: ['Retry'],
      })),
    });

    await env.DB.prepare(
      `CREATE TRIGGER fail_retry_batch BEFORE INSERT ON bookmarks
       WHEN NEW.title = 'Retry import 8'
       BEGIN SELECT RAISE(ABORT, 'Second import batch failed'); END`,
    ).run();

    const failed = await apiFetch('/transfer/import?format=json&strategy=skip', {
      method: 'POST',
      headers: adminHeaders,
      body: payload,
    });
    expect(failed.status).toBe(500);

    const partialPage = (await listBookmarks('?view=all&offset=0&limit=50')).page;
    const savedCount = partialPage.total ?? 0;
    expect(savedCount).toBeGreaterThan(0);
    expect(savedCount).toBeLessThan(13);
    expect(partialPage.items.every((item) => item.tags.includes('Retry'))).toBe(true);

    await env.DB.prepare('DROP TRIGGER fail_retry_batch').run();

    const retried = await apiJson<ImportSummary>('/transfer/import?format=json&strategy=skip', {
      method: 'POST',
      headers: adminHeaders,
      body: payload,
    });
    expect(retried).toMatchObject({
      bookmarksCreated: 13 - savedCount,
      bookmarksSkipped: savedCount,
    });
    const finalPage = (await listBookmarks('?view=all&offset=0&limit=50')).page;
    expect(finalPage.total).toBe(13);
    expect(finalPage.items.every((item) => item.tags.includes('Retry'))).toBe(true);
  });

  it.each([
    { count: 25, strategy: 'skip', queryBudget: 4 },
    { count: 100, strategy: 'update', queryBudget: 6 },
  ] as const)(
    'retains the tag query budget for $count bookmarks with $strategy',
    async ({ count, strategy, queryBudget }) => {
      const data = parseJson(
        JSON.stringify({
          version: 2,
          bookmarks: Array.from({ length: count }, (_, index) => ({
            title: `Budget ${index}`,
            url: `https://tag-budget-${index}.example.com`,
            visibility: 'private',
            tags: ['Shared'],
          })),
        }),
      );
      if (strategy === 'update') await importTransferData(drizzle(env.DB), data, 'skip');
      let tagQueries = 0;
      const db = drizzle(env.DB, {
        logger: {
          logQuery(query, params) {
            expect(params.length).toBeLessThanOrEqual(100);
            if (/"(?:bookmark_tags|tags)"/.test(query)) tagQueries += 1;
          },
        },
      });
      const summary = await importTransferData(db, data, strategy);
      expect(summary).toMatchObject(
        strategy === 'skip'
          ? { bookmarksCreated: count, bookmarksUpdated: 0 }
          : { bookmarksCreated: 0, bookmarksUpdated: count },
      );
      expect(tagQueries).toBeLessThanOrEqual(queryBudget);
      const tags = await listTags();
      expect(tags.find((tag) => tag.name === 'Shared')?.bookmarkCount).toBe(count);
    },
  );

  it('batches legacy permission reads and 60 imported categories within minimal D1 queries', async () => {
    const legacyData = parseJson(
      JSON.stringify({
        version: 1,
        bookmarks: Array.from({ length: 120 }, (_, index) => ({
          title: `Legacy budget ${index}`,
          url: `https://legacy-budget-${index}.example.com`,
          tags: [],
        })),
      }),
    );
    await importTransferData(drizzle(env.DB), legacyData, 'skip');

    const legacyObs = observeDb();
    expect((await importTransferData(legacyObs.db, legacyData, 'update')).bookmarksUpdated).toBe(
      120,
    );
    const reads = legacyObs.queries
      .map((item) => item.query)
      .filter((query) => /^\s*(select|with)/i.test(query));
    expect(reads.length).toBeLessThanOrEqual(8);
    expect(reads.join('\n')).not.toMatch(/json_group_array|COUNT\(/i);

    await resetDatabase();
    const categories = [
      ...Array.from({ length: 20 }, (_, index) => ({
        name: `根分类${index}`,
        slug: `root-${index}`,
        parentSlug: null,
        visibility: 'public' as const,
      })),
      ...Array.from({ length: 40 }, (_, index) => ({
        name: `子分类${index}`,
        slug: `child-${index}`,
        parentSlug: `root-${index % 20}`,
        visibility: 'public' as const,
      })),
    ];
    const catObs = observeDb();
    await importTransferData(
      catObs.db,
      {
        version: 2,
        exportedAt: new Date().toISOString(),
        categories,
        bookmarks: [
          {
            title: 'Target',
            url: 'https://batch-cat.example.com',
            categorySlug: 'child-39',
            tags: [],
          },
        ],
      },
      'skip',
    );
    const categoryWrites = catObs.queries.filter((item) =>
      /^(insert|update)\s+.*"categories"/i.test(item.query),
    );
    expect(categoryWrites.length).toBeLessThanOrEqual(6);

    const listedCats = await listCategories();
    expect(listedCats.filter((item) => item.systemKey === null)).toHaveLength(60);
    const root19 = listedCats.find((item) => item.slug === 'root-19');
    const child39 = listedCats.find((item) => item.slug === 'child-39');
    expect(child39?.parentId).toBe(root19?.id);
  });

  it('matches legacy empty normalized URLs while ignoring unrelated records', async () => {
    await env.DB.prepare(
      "INSERT INTO bookmarks (title, url, url_normalized, visibility) VALUES ('Legacy', 'https://legacy-empty.example.com/', '', 'public')",
    ).run();
    const summary = await apiJson<ImportSummary>('/transfer/import?format=json&strategy=update', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        version: 1,
        bookmarks: [{ title: 'Updated legacy', url: 'https://legacy-empty.example.com', tags: [] }],
      }),
    });
    expect(summary).toMatchObject({ bookmarksCreated: 0, bookmarksUpdated: 1 });
    expect((await listBookmarks('?view=all')).page.items[0]?.title).toBe('Updated legacy');
  });

  it('logs both bookmark and tag failures, returns 500, and can be repaired with update', async () => {
    const payload = JSON.stringify({
      version: 2,
      bookmarks: Array.from({ length: 13 }, (_, index) => ({
        title: `Double failure ${index}`,
        url: `https://double-failure-${index}.example.com`,
        tags: ['Recovered'],
      })),
    });
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    await env.DB.batch([
      env.DB.prepare(`CREATE TRIGGER fail_bookmark_batch BEFORE INSERT ON bookmarks
        WHEN NEW.title = 'Double failure 8'
        BEGIN SELECT RAISE(ABORT, 'Bookmark batch failure'); END`),
      env.DB.prepare(`CREATE TRIGGER fail_tag_cleanup BEFORE INSERT ON tags
        BEGIN SELECT RAISE(ABORT, 'Tag cleanup failure'); END`),
    ]);

    const response = await app.fetch(
      new Request('https://example.com/api/v1/transfer/import?format=json', {
        method: 'POST',
        headers: adminHeaders,
        body: payload,
      }),
      env,
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: { code: 'internal_error' },
    });
    const logged = errorLog.mock.calls
      .map(([entry]) => entry)
      .find((entry) => entry.event === 'transfer' && entry.outcome === 'failed');
    expect(logged).toMatchObject({
      operation: 'import',
      phase: 'tags',
      requestId: expect.any(String),
      counts: { bookmarksCreated: 8 },
      failures: [
        {
          role: 'operation',
          phase: 'insert-bookmarks',
          type: expect.any(String),
          cause: expect.any(Object),
        },
        { role: 'cleanup', phase: 'tags', type: expect.any(String), cause: expect.any(Object) },
      ],
    });
    expect(JSON.stringify(logged)).not.toMatch(
      /double-failure|Double failure|Recovered|params:|INSERT INTO/i,
    );

    await env.DB.batch([
      env.DB.prepare('DROP TRIGGER fail_bookmark_batch'),
      env.DB.prepare('DROP TRIGGER fail_tag_cleanup'),
    ]);

    const retried = await apiJson<ImportSummary>('/transfer/import?format=json&strategy=update', {
      method: 'POST',
      headers: adminHeaders,
      body: payload,
    });
    expect(retried).toMatchObject({ bookmarksCreated: 5, bookmarksUpdated: 8 });
    const allTags = await listTags();
    expect(allTags.find((tag) => tag.name === 'Recovered')?.bookmarkCount).toBe(13);
  });

  it('restores active and deleted records sharing a normalized URL without duplication', async () => {
    const shared = {
      url: 'https://restore-duplicates.example.com/path',
      addedAt: '2024-01-01T00:00:00.000Z',
      tags: ['Backup'],
    };
    const payload = JSON.stringify({
      version: 2,
      categories: [{ name: 'Restore', slug: 'restore', visibility: 'public' }],
      bookmarks: [
        { ...shared, title: 'Active', categorySlug: 'restore', visibility: 'public' },
        {
          ...shared,
          title: 'Deleted one',
          deletedAt: '2024-01-02T00:00:00.000Z',
          categorySlug: 'restore',
          visibility: 'private',
        },
        {
          ...shared,
          title: 'Deleted two with the same identity',
          url: 'https://RESTORE-duplicates.example.com/path/#old',
          deletedAt: '2024-01-02T00:00:00.000Z',
        },
        { ...shared, title: 'Deleted later', deletedAt: '2024-01-03T00:00:00.000Z' },
        {
          title: 'Archived',
          url: 'https://restore-archived.example.com',
          archivedAt: '2024-01-04T00:00:00.000Z',
          tags: [],
        },
      ],
    });
    const postImport = (body: string) =>
      apiJson<ImportSummary>('/transfer/import?format=json', {
        method: 'POST',
        headers: adminHeaders,
        body,
      });

    expect(await postImport(payload)).toMatchObject({ bookmarksCreated: 5, bookmarksSkipped: 0 });
    const backup = await (
      await apiFetch('/transfer/export?format=json', { headers: adminHeaders })
    ).text();
    const before = parseJson(backup).bookmarks;
    expect(before).toHaveLength(5);

    await resetDatabase();
    expect(await postImport(backup)).toMatchObject({ bookmarksCreated: 5, bookmarksSkipped: 0 });
    expect(await postImport(backup)).toMatchObject({ bookmarksCreated: 0, bookmarksSkipped: 5 });

    const afterText = await (
      await apiFetch('/transfer/export?format=json', { headers: adminHeaders })
    ).text();
    const after = parseJson(afterText).bookmarks;
    const sortByTitle = (rows: typeof before) =>
      rows.sort((a, b) => a.title.localeCompare(b.title));
    expect(sortByTitle(after)).toEqual(sortByTitle(before));
  });

  it('updates live URLs while leaving deleted history untouched and creates live URLs alongside legacy history', async () => {
    const original = JSON.stringify({
      version: 2,
      bookmarks: [
        { title: 'Live', url: 'https://update-live.example.com', tags: ['live'] },
        {
          title: 'History',
          url: 'https://update-live.example.com',
          deletedAt: '2024-01-02T00:00:00.000Z',
          addedAt: '2024-01-01T00:00:00.000Z',
          tags: ['history'],
        },
      ],
    });
    await apiJson<ImportSummary>('/transfer/import?format=json', {
      method: 'POST',
      headers: adminHeaders,
      body: original,
    });
    const updated = await apiJson<ImportSummary>('/transfer/import?format=json&strategy=update', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        version: 2,
        bookmarks: [
          { title: 'Updated live', url: 'https://update-live.example.com', tags: ['updated'] },
        ],
      }),
    });
    expect(updated).toMatchObject({ bookmarksUpdated: 1, bookmarksCreated: 0 });
    const exportedText = await (
      await apiFetch('/transfer/export?format=json', { headers: adminHeaders })
    ).text();
    expect(parseJson(exportedText).bookmarks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: 'Updated live', deletedAt: null, tags: ['updated'] }),
        expect.objectContaining({
          title: 'History',
          deletedAt: '2024-01-02 00:00:00',
          tags: ['history'],
        }),
      ]),
    );

    // 仅存在旧版删除历史时，重复导入不重复建历史，且可正常创建新的活跃记录
    await resetDatabase();
    const legacyHistory = JSON.stringify({
      version: 1,
      bookmarks: [
        {
          title: 'Legacy history',
          url: 'https://legacy-history.example.com',
          deletedAt: '2024-01-02T00:00:00.000Z',
        },
      ],
    });
    for (const expectedCreated of [1, 0]) {
      const res = await apiJson<ImportSummary>('/transfer/import?format=json', {
        method: 'POST',
        headers: adminHeaders,
        body: legacyHistory,
      });
      expect(res).toMatchObject({ bookmarksCreated: expectedCreated });
    }
    const createdLive = await apiJson<ImportSummary>(
      '/transfer/import?format=json&strategy=update',
      {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          bookmarks: [{ title: 'New live', url: 'https://legacy-history.example.com' }],
        }),
      },
    );
    expect(createdLive).toMatchObject({ bookmarksCreated: 1, bookmarksUpdated: 0 });
    expect((await listBookmarks('?view=all&offset=0')).page.total).toBe(2);
  });

  it.each([
    {
      name: 'bookmark reference',
      categories: [{ name: 'New category', slug: 'new-category' }],
      bookmarks: [
        { title: 'Missing category', url: 'https://bad-ref.example.com', categorySlug: 'missing' },
      ],
    },
    {
      name: 'parent reference',
      categories: [{ name: 'New category', slug: 'new-category', parentSlug: 'missing' }],
      bookmarks: [],
    },
    {
      name: 'category cycle',
      categories: [
        { name: 'First', slug: 'first', parentSlug: 'second' },
        { name: 'Second', slug: 'second', parentSlug: 'first' },
      ],
      bookmarks: [],
    },
  ])('validates every $name before creating any records', async ({ categories, bookmarks }) => {
    const response = await apiFetch('/transfer/import?format=json', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ version: 2, categories, bookmarks }),
    });
    expect(response.status).toBe(400);
    expect((await listCategories()).filter((item) => item.systemKey === null)).toHaveLength(0);
    expect((await listBookmarks('?view=all&offset=0')).page.total).toBe(0);
  });

  it.each([undefined, '1'])(
    'cancels an oversized body regardless of Content-Length %s',
    async (length) => {
      const chunk = new Uint8Array(1024 * 1024);
      let reads = 0;
      const cancel = vi.fn();
      const body = new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            reads += 1;
            controller.enqueue(chunk);
          },
          cancel,
        },
        { highWaterMark: 0 },
      );
      const response = await app.fetch(
        new Request('https://example.com/api/v1/transfer/import?format=json', {
          method: 'POST',
          headers: { ...adminHeaders, ...(length ? { 'Content-Length': length } : {}) },
          body,
        }),
        env,
      );
      expect(response.status).toBe(413);
      expect(await response.json()).toMatchObject({ error: { code: 'too_large' } });
      expect(reads).toBe(11);
      expect(cancel).toHaveBeenCalledOnce();
    },
  );

  it('accepts exactly 10 MB and decodes a UTF-8 character split across body chunks', async () => {
    const encoder = new TextEncoder();
    const json = encoder.encode(
      JSON.stringify({ bookmarks: [{ title: '中文', url: 'https://chunked-utf8.example.com' }] }),
    );
    const split = json.indexOf(0xe4) + 1;
    const chunks = [
      json.slice(0, split),
      json.slice(split),
      new Uint8Array(10 * 1024 * 1024 - json.byteLength).fill(32),
    ];
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks.shift();
        if (chunk) controller.enqueue(chunk);
        else controller.close();
      },
    });
    const response = await app.fetch(
      new Request('https://example.com/api/v1/transfer/import?format=json', {
        method: 'POST',
        headers: adminHeaders,
        body,
      }),
      env,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ bookmarksCreated: 1 });
    expect((await listBookmarks('?view=all')).page.items[0]?.title).toBe('中文');
  });

  it('round-trips duplicate URLs across categories, maps renamed common category, and migrates legacy isPinned backups privately', async () => {
    const postImport = (body: string) =>
      apiJson<ImportSummary>('/transfer/import?format=json', {
        method: 'POST',
        headers: adminHeaders,
        body,
      });

    const legacy = {
      version: 2,
      categories: [
        { name: '工作私有', slug: 'work-private', visibility: 'private' },
        { name: '常用', slug: 'common', visibility: 'public' },
      ],
      bookmarks: [
        {
          title: 'Secret Pinned',
          url: 'https://shared-roundtrip.example.com',
          visibility: 'public',
          isPinned: true,
          categorySlug: 'work-private',
          tags: ['Sec'],
        },
        {
          title: 'In Common Already',
          url: 'https://in-common-already.example.com',
          visibility: 'public',
          isPinned: true,
          categorySlug: 'common',
          tags: ['Fast'],
        },
      ],
    };
    expect(await postImport(JSON.stringify(legacy))).toMatchObject({ bookmarksCreated: 3 });

    const cats = await listCategories();
    const commonCat = cats.find((c) => c.systemKey === 'common')!;
    expect(cats.filter((c) => c.systemKey === 'common')).toHaveLength(1);

    const commonPage = (await listBookmarks(`?category=${commonCat.slug}&categoryOnly=true`)).page;
    expect(commonPage.items.find((i) => i.title === 'Secret Pinned')).toMatchObject({
      url: 'https://shared-roundtrip.example.com',
      visibility: 'private',
    });

    // 重命名内置「常用」后导出、清空非系统分类并再导入，按 systemKey='common' 映射到改名后的内置分类
    await apiFetch(`/categories/${commonCat.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ name: '精选导航' }),
    });
    const exportedText = await (
      await apiFetch('/transfer/export?format=json', { headers: adminHeaders })
    ).text();

    await resetDatabase();
    await apiFetch(`/categories/${commonCat.id}`, {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ name: '目标常用' }),
    });
    expect(await postImport(exportedText)).toMatchObject({
      bookmarksCreated: 3,
      bookmarksSkipped: 0,
    });
  });

  it('imports a category tree and restores bookmark assignment', async () => {
    const payload = JSON.stringify({
      version: 1,
      categories: [
        { name: '导入根', slug: 'import-root', parentSlug: null },
        { name: '导入子', slug: 'import-child', parentSlug: 'import-root' },
      ],
      bookmarks: [
        {
          title: 'In child',
          url: 'https://import-child.example.com',
          categorySlug: 'import-child',
        },
      ],
    });
    const summary = await apiJson<ImportSummary>('/transfer/import?format=json&strategy=skip', {
      method: 'POST',
      headers: adminHeaders,
      body: payload,
    });
    expect(summary.bookmarksCreated).toBe(1);

    const cats = await listCategories();
    const root = cats.find((item) => item.slug === 'import-root');
    const child = cats.find((item) => item.slug === 'import-child');
    expect(child?.parentId).toBe(root?.id);

    const { page } = await listBookmarks('?category=import-root');
    expect(page.items.some((bookmark) => bookmark.url.includes('import-child.example.com'))).toBe(
      true,
    );
  });

  it('preserves private protection when restoring a private common category to an empty DB or merging into a non-empty public DB', async () => {
    const privateBackup = JSON.stringify({
      version: 2,
      categories: [
        { name: '常用', slug: 'common', systemKey: 'common', visibility: 'private' },
        { name: '私密子栏', slug: 'Secret Child', parentSlug: 'common', visibility: 'public' },
      ],
      bookmarks: [
        {
          title: 'Private Child Link',
          url: 'https://secret-child.example.com',
          categorySlug: 'Secret Child',
          visibility: 'public',
          tags: [],
        },
      ],
    });

    await apiJson<ImportSummary>('/transfer/import?format=json&strategy=skip', {
      method: 'POST',
      headers: adminHeaders,
      body: privateBackup,
    });
    expect((await listBookmarks('', {})).page.items).toHaveLength(0);
    expect(
      (await listBookmarks('?category=secret-child')).page.items.map((item) => item.title),
    ).toEqual(['Private Child Link']);

    await resetDatabase();
    const commonCat = (await listCategories()).find((item) => item.systemKey === 'common')!;
    await createBookmark({
      title: 'Existing Public Common',
      url: 'https://public-common.example.com',
      categoryId: commonCat.id,
      visibility: 'public',
    });

    await apiJson<ImportSummary>('/transfer/import?format=json&strategy=skip', {
      method: 'POST',
      headers: adminHeaders,
      body: privateBackup,
    });
    expect((await listBookmarks('', {})).page.items.map((item) => item.title)).toEqual([
      'Existing Public Common',
    ]);
  });

  it('html strategy=update preserves existing tags, archive state, iconUrl, and description', async () => {
    const existing = await createBookmark({
      title: 'Old Title',
      url: 'https://html-keep.example.com',
      description: 'Keep description',
      iconUrl: 'https://html-keep.example.com/keep.png',
      tags: ['KeepTag'],
    });
    await apiFetch(`/bookmarks/${existing.id}/archive`, {
      method: 'POST',
      headers: adminHeaders,
    });

    const htmlBody = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><A HREF="https://html-keep.example.com" ICON_URI="" ICON="data:image/png;base64,AAAA">New Title</A>
</DL><p>`;
    await apiJson<ImportSummary>('/transfer/import?format=html&strategy=update', {
      method: 'POST',
      headers: { ...authOnlyHeaders, 'Content-Type': 'text/html' },
      body: htmlBody,
    });

    const after = await apiJson<Bookmark>(`/bookmarks/${existing.id}`, { headers: adminHeaders });
    expect(after.title).toBe('New Title');
    expect(after.description).toBe('Keep description');
    expect(after.iconUrl).toBe('https://html-keep.example.com/keep.png');
    expect(after.archivedAt).not.toBeNull();
    expect(after.tags).toEqual(['KeepTag']);
  });

  it('flattens deep JSON and HTML imports while preserving inherited privacy and existing hierarchy', async () => {
    const deepJson = {
      version: 2,
      categories: [
        { name: 'Deepest', slug: 'deepest', parentSlug: 'deep', visibility: 'public' },
        { name: 'Deep', slug: 'deep', parentSlug: 'hidden', visibility: 'public' },
        { name: 'Hidden', slug: 'hidden', parentSlug: 'root', visibility: 'private' },
        { name: 'Root', slug: 'root', visibility: 'public' },
      ],
      bookmarks: [
        {
          title: 'Private',
          url: 'https://private-deep.example.com',
          categorySlug: 'deepest',
          visibility: 'public',
        },
      ],
    };
    expect(
      await apiJson<ImportSummary>('/transfer/import?format=json', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify(deepJson),
      }),
    ).toMatchObject({ categoriesFlattened: 2, bookmarksCreated: 1, errors: [] });

    const cats = await listCategories();
    const root = cats.find((item) => item.slug === 'root')!;
    for (const slug of ['deep', 'deepest']) {
      expect(cats.find((item) => item.slug === slug)).toMatchObject({
        parentId: root.id,
        visibility: 'private',
      });
    }
    expect(
      await apiJson<ImportSummary>('/transfer/import?format=json', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify(deepJson),
      }),
    ).toMatchObject({ categoriesFlattened: 0, bookmarksSkipped: 1 });

    // 嵌套 HTML 文件夹同样拍平至两层
    await resetDatabase();
    const deepHtml =
      '<!DOCTYPE NETSCAPE-Bookmark-file-1>\n<DL><p>\n<DT><H3>Root</H3>\n<DL><p>\n<DT><H3>Child</H3>\n<DL><p>\n<DT><H3>Deep</H3>\n<DL><p>\n<DT><A HREF="https://html-depth.example.com">HTML</A>\n</DL><p>\n</DL><p>\n</DL><p>\n</DL><p>';
    expect(
      await apiJson<ImportSummary>('/transfer/import?format=html', {
        method: 'POST',
        headers: { ...authOnlyHeaders, 'Content-Type': 'text/html' },
        body: deepHtml,
      }),
    ).toMatchObject({ categoriesFlattened: 1, bookmarksCreated: 1 });
    const htmlCats = await listCategories();
    const htmlRoot = htmlCats.find((item) => item.slug === 'root')!;
    expect(htmlCats.find((item) => item.slug === 'deep')?.parentId).toBe(htmlRoot.id);

    // 与已有私有父分类合并时保留其层级和继承隐私
    await resetDatabase();
    const existingRoot = await createCategory({ name: 'ExistingRoot', visibility: 'public' });
    const existingParent = await createCategory({
      name: 'ExistingParent',
      parentId: existingRoot.id,
      visibility: 'private',
    });
    expect(
      await apiJson<ImportSummary>('/transfer/import?format=json', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          version: 2,
          categories: [
            { name: 'ExistingParent', slug: existingParent.slug, visibility: 'public' },
            {
              name: 'Promoted',
              slug: 'promoted',
              parentSlug: existingParent.slug,
              visibility: 'public',
            },
          ],
          bookmarks: [],
        }),
      }),
    ).toMatchObject({ categoriesFlattened: 1, errors: [] });

    const mergedCats = await listCategories();
    expect(mergedCats.find((item) => item.slug === existingParent.slug)).toMatchObject({
      parentId: existingRoot.id,
      visibility: 'private',
    });
    expect(mergedCats.find((item) => item.slug === 'promoted')).toMatchObject({
      parentId: existingRoot.id,
      visibility: 'private',
    });
  });
});
