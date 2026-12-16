import type { ImportSummary } from '../../src/shared/api/types';
import type { TransferBookmark, TransferData } from '../../src/worker/transfer/types';

import { env } from 'cloudflare:workers';
import { drizzle } from 'drizzle-orm/d1';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTransferLog } from '../../src/worker/observability';
import { exportTransferStream } from '../../src/worker/services/transfer-export';
import { parseHtml } from '../../src/worker/transfer/html';
import { parseJson } from '../../src/worker/transfer/json';
import {
  adminHeaders,
  apiFetch,
  apiJson,
  authOnlyHeaders,
  createBookmark,
  createCategory,
  listBookmarks,
  resetDatabase,
} from './_helpers';

describe('transfer export api', () => {
  beforeEach(() => resetDatabase());
  afterEach(() => vi.restoreAllMocks());

  it('checks export readiness and sets defensive headers on export downloads', async () => {
    const prepare = await apiJson<{ ready: boolean }>('/transfer/export/prepare?format=html', {
      headers: authOnlyHeaders,
    });
    expect(prepare).toEqual({ ready: true });

    const htmlExport = await apiFetch('/transfer/export?format=html', { headers: authOnlyHeaders });
    expect(htmlExport.status).toBe(200);
    expect(htmlExport.headers.get('Cache-Control')).toBe('private, no-store');
    expect(htmlExport.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(htmlExport.headers.get('Content-Security-Policy')).toBe('sandbox');
  });

  it('exports a flat versioned json backup with tags, categories, and exact projection fields', async () => {
    const categories = [
      {
        name: 'Private root',
        slug: 'backup-root',
        parentSlug: null,
        icon: null,
        visibility: 'private' as const,
      },
      {
        name: 'Child',
        slug: 'backup-child',
        parentSlug: 'backup-root',
        icon: 'Folder',
        visibility: 'public' as const,
      },
    ];
    const rich = {
      title: 'Rich & historical',
      visibility: 'public',
      url: 'https://rich-backup.example.com/path#hash',
      description: 'A description <with> & symbols',
      iconUrl: 'https://icons.example.com/rich.png',
      sortOrder: 0,
      categorySlug: 'backup-child',
      tags: ['Docs', 'Design'],
      archivedAt: '2026-09-02 11:12:13',
      deletedAt: '2026-09-03 12:13:14',
      addedAt: '2026-09-01 10:11:12',
    } satisfies TransferBookmark;
    const empty = {
      title: 'Empty fields',
      visibility: 'private',
      url: 'https://empty-backup.example.com',
      description: null,
      iconUrl: null,
      sortOrder: 0,
      categorySlug: null,
      tags: [],
      archivedAt: null,
      deletedAt: null,
      addedAt: '2026-09-04 00:00:00',
    } satisfies TransferBookmark;

    await apiJson<ImportSummary>('/transfer/import?format=json', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        version: 2,
        categories,
        bookmarks: [rich, empty],
      }),
    });

    const data = await apiJson<TransferData>('/transfer/export?format=json', {
      headers: authOnlyHeaders,
    });
    expect(Object.keys(data).sort()).toEqual(['bookmarks', 'categories', 'exportedAt', 'version']);
    expect(data.version).toBe(2);
    expect(Number.isFinite(Date.parse(data.exportedAt))).toBe(true);
    expect(data.categories).toEqual([
      expect.objectContaining({ name: '常用', slug: 'common', systemKey: 'common' }),
      ...categories,
    ]);
    expect(data.bookmarks).toHaveLength(2);
    for (const expected of [rich, empty]) {
      const record = data.bookmarks.find((bookmark) => bookmark.url === expected.url);
      expect(record && { ...record, tags: (record.tags ?? []).toSorted() }).toEqual({
        ...expected,
        tags: expected.tags.toSorted(),
      });
    }
  });

  it('streams multiple pages of JSON and HTML without losing categories or tags', async () => {
    const bookmarks = Array.from({ length: 601 }, (_, index) => ({
      title: `Stream site ${index}`,
      url: `https://stream-${index}.example.com`,
      categorySlug: 'stream-root',
      tags: ['Shared', `Tag ${index % 3}`],
      visibility: index % 2 === 0 ? 'public' : 'private',
    }));
    const imported = await apiJson<ImportSummary>('/transfer/import?format=json&strategy=skip', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        version: 2,
        categories: [{ name: 'Stream root', slug: 'stream-root', visibility: 'public' }],
        bookmarks,
      }),
    });
    expect(imported.bookmarksCreated).toBe(601);

    const jsonResponse = await apiFetch('/transfer/export?format=json', {
      headers: authOnlyHeaders,
    });
    expect(jsonResponse.status).toBe(200);
    expect(jsonResponse.body).not.toBeNull();
    const json = parseJson(await jsonResponse.text());
    expect(json.version).toBe(2);
    const exported = json.bookmarks.filter((bookmark) => bookmark.url.includes('stream-'));
    expect(exported).toHaveLength(601);
    expect(exported.every((bookmark) => (bookmark.tags ?? []).includes('Shared'))).toBe(true);
    expect(exported.filter((bookmark) => bookmark.visibility === 'private')).toHaveLength(300);

    const htmlResponse = await apiFetch('/transfer/export?format=html', {
      headers: authOnlyHeaders,
    });
    expect(htmlResponse.status).toBe(200);
    const html = parseHtml(await htmlResponse.text());
    const htmlBookmarks = html.bookmarks.filter((bookmark) => bookmark.url.includes('stream-'));
    expect(htmlBookmarks).toHaveLength(601);
    expect(htmlBookmarks.every((bookmark) => bookmark.categorySlug === 'stream-root')).toBe(true);
  });

  it.each(['json', 'html'] as const)(
    'fails the %s download when its second page cannot be read',
    async (format) => {
      await apiJson<ImportSummary>('/transfer/import?format=json', {
        method: 'POST',
        headers: adminHeaders,
        body: JSON.stringify({
          bookmarks: Array.from({ length: 301 }, (_, index) => ({
            title: `Failure page ${index}`,
            url: `https://failure-page-${index}.example.com`,
          })),
        }),
      });

      // 第 1 次 db.all 读取分类，第 2 次读取第 1 页（300 条），第 3 次读取第 2 页时注入故障
      const db = drizzle(env.DB);
      const originalAll = db.all.bind(db);
      let allCalls = 0;
      db.all = ((...args: Parameters<typeof originalAll>) => {
        allCalls += 1;
        if (allCalls === 3) {
          return Promise.reject(new Error('Second export page failed'));
        }
        return originalAll(...args);
      }) as typeof db.all;

      const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
      const stream = await exportTransferStream(
        db,
        format,
        createTransferLog('export', 'failed-stream'),
      );
      await expect(new Response(stream).text()).rejects.toThrow('Second export page failed');
      expect(errorLog).toHaveBeenCalledWith(
        expect.objectContaining({
          requestId: 'failed-stream',
          phase: 'stream',
          outcome: 'failed',
          counts: { categoriesRead: 1, bookmarksRead: 300 },
        }),
      );

      const recovered = await apiFetch(`/transfer/export?format=${format}`, {
        headers: authOnlyHeaders,
      });
      const text = await recovered.text();
      expect((format === 'json' ? parseJson(text) : parseHtml(text)).bookmarks).toHaveLength(301);
    },
  );

  it('streams nested and empty HTML folders with uncategorized bookmarks and multiline descriptions', async () => {
    await apiJson<ImportSummary>('/transfer/import?format=json&strategy=skip', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        version: 2,
        categories: [
          { name: 'Stream parent', slug: 'stream-parent' },
          { name: 'Stream child', slug: 'stream-child', parentSlug: 'stream-parent' },
          { name: 'Stream empty', slug: 'stream-empty' },
        ],
        bookmarks: [
          {
            title: 'Nested',
            url: 'https://nested-stream.example.com',
            categorySlug: 'stream-child',
            description: 'Line 1\nLine 2',
          },
          { title: 'Loose', url: 'https://loose-stream.example.com' },
        ],
      }),
    });

    const response = await apiFetch('/transfer/export?format=html', { headers: authOnlyHeaders });
    expect(response.status).toBe(200);
    const parsed = parseHtml(await response.text());
    expect(parsed.bookmarks).toHaveLength(2);
    expect(new Set(parsed.bookmarks.map((bookmark) => bookmark.url)).size).toBe(2);
    expect(parsed.categories?.find((item) => item.slug === 'stream-child')?.parentSlug).toBe(
      'stream-parent',
    );
    expect(parsed.categories?.some((item) => item.slug === 'stream-empty')).toBe(true);
    const nested = parsed.bookmarks.find((item) => item.url.includes('nested-stream'));
    expect(nested?.categorySlug).toBe('stream-child');
    expect(nested?.description).toBe('Line 1\nLine 2');
    expect(
      parsed.bookmarks.find((item) => item.url.includes('loose-stream'))?.categorySlug,
    ).toBeNull();
  });

  it('preserves custom bookmark order across JSON and HTML export/import roundtrips', async () => {
    const cat = await createCategory({ name: 'Ordered Export' });
    const first = await createBookmark({
      title: 'First Added',
      url: 'https://order-export-1.example.com',
      categoryId: cat.id,
    });
    const second = await createBookmark({
      title: 'Second Added',
      url: 'https://order-export-2.example.com',
      categoryId: cat.id,
    });
    const third = await createBookmark({
      title: 'Third Added',
      url: 'https://order-export-3.example.com',
      categoryId: cat.id,
    });

    const reorderResp = await apiFetch('/bookmarks/reorder', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ ids: [third.id, first.id, second.id] }),
    });
    expect(reorderResp.status).toBe(204);

    // HTML 文件夹内按自定义顺序导出
    const htmlResp = await apiFetch('/transfer/export?format=html', { headers: authOnlyHeaders });
    const htmlParsed = parseHtml(await htmlResp.text());
    expect(htmlParsed.bookmarks.map((item) => item.title)).toEqual([
      'Third Added',
      'First Added',
      'Second Added',
    ]);

    // JSON 导出后清空重建并导入，保留自定义顺序
    const jsonText = await (
      await apiFetch('/transfer/export?format=json', { headers: authOnlyHeaders })
    ).text();
    await resetDatabase();
    await apiJson<ImportSummary>('/transfer/import?format=json', {
      method: 'POST',
      headers: adminHeaders,
      body: jsonText,
    });
    const restoredPage = (await listBookmarks(`?category=${cat.slug}&categoryOnly=true`)).page;
    expect(restoredPage.items.map((item) => item.title)).toEqual([
      'Third Added',
      'First Added',
      'Second Added',
    ]);
  });

  it('exports HTML across 60+ categories within D1 query budgets without N+1 queries', async () => {
    const categories = [
      ...Array.from({ length: 20 }, (_, index) => ({
        name: `导出根${index}`,
        slug: `export-root-${index}`,
        parentSlug: null,
        visibility: 'public' as const,
      })),
      ...Array.from({ length: 40 }, (_, index) => ({
        name: `导出子${index}`,
        slug: `export-child-${index}`,
        parentSlug: `export-root-${index % 20}`,
        visibility: 'public' as const,
      })),
    ];
    await apiJson<ImportSummary>('/transfer/import?format=json', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        version: 2,
        categories,
        bookmarks: [
          {
            title: 'Target',
            url: 'https://export-budget.example.com',
            categorySlug: 'export-child-39',
            tags: [],
          },
        ],
      }),
    });

    const queries: string[] = [];
    const db = drizzle(env.DB, {
      logger: {
        logQuery(query) {
          queries.push(query);
        },
      },
    });
    const stream = await exportTransferStream(db, 'html');
    const htmlOutput = await new Response(stream).text();
    expect(htmlOutput).toContain('https://export-budget.example.com');
    expect(queries.length).toBeLessThanOrEqual(5);
  });
});
