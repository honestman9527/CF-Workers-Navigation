import type { CategorySystemKey, Visibility } from '../../shared/api/types';
import type { TransferLog } from '../observability';
import type { ExportFormat, TransferBookmark, TransferCategory } from '../transfer/types';
import type { Db } from '../types';

import { sql } from 'drizzle-orm';

import { decodeListCursor, encodeListCursor } from '../cursor';
import {
  HTML_EXPORT_HEADER,
  serializeHtmlBookmark,
  serializeHtmlFolderEnd,
  serializeHtmlFolderStart,
} from '../transfer/html';

const EXPORT_PAGE_SIZE = 300;

type ExportCategory = {
  id: number;
  parentId: number | null;
  systemKey: CategorySystemKey | null;
  name: string;
  slug: string;
  icon: string | null;
  visibility: Visibility;
};

type ExportBookmarkRow = {
  id: number;
  created_at: string;
  title: string;
  visibility: Visibility;
  url: string;
  description: string | null;
  icon_url: string | null;
  sort_order: number;
  category_id: number | null;
  category_slug: string | null;
  archived_at: string | null;
  deleted_at: string | null;
  tag_names: string;
};

function readExportCategories(db: Db): Promise<ExportCategory[]> {
  return db.all<ExportCategory>(sql`
    SELECT id, parent_id AS parentId, system_key AS systemKey, name, slug, icon, visibility FROM categories
    ORDER BY sort_order, name COLLATE NOCASE, id
  `);
}

/** 启动前确认分类可读；不预扫描书签分页，也不保证后续下载成功。 */
export async function prepareTransferExport(db: Db, log?: TransferLog): Promise<void> {
  log?.phase('categories');
  try {
    const categoriesList = await readExportCategories(db);
    log?.count('categoriesRead', categoriesList.length);
    log?.finish('success');
  } catch (error) {
    log?.finish('failed', error);
    throw error;
  }
}

function toTransferBookmark(row: ExportBookmarkRow): TransferBookmark {
  // SQLite's json_group_array always produces JSON; the null entry of an
  // untagged bookmark must not escape into the backup's tag list.
  const names: unknown = JSON.parse(row.tag_names);
  return {
    title: row.title,
    visibility: row.visibility,
    url: row.url,
    description: row.description,
    iconUrl: row.icon_url,
    sortOrder: row.sort_order,
    categorySlug: row.category_slug,
    tags: Array.isArray(names)
      ? names.filter((name): name is string => typeof name === 'string')
      : [],
    archivedAt: row.archived_at,
    deletedAt: row.deleted_at,
    addedAt: row.created_at,
  };
}

/** 全状态有界读取，避免按分类 N+1 查询突破 D1 Free 单次调用查询预算。 */
async function readExportPage(
  db: Db,
  cursorValue?: string,
  log?: TransferLog,
): Promise<{
  rows: Array<{ id: number; categoryId: number | null; bookmark: TransferBookmark }>;
  nextCursor: string | null;
}> {
  const cursor = decodeListCursor(cursorValue);
  const cursorCondition = cursor
    ? sql`WHERE (b.created_at < ${cursor.createdAt} OR (b.created_at = ${cursor.createdAt} AND b.id < ${cursor.id}))`
    : sql``;
  const orderBy = sql`ORDER BY b.created_at DESC, b.id DESC`;
  const rows = await db.all<ExportBookmarkRow>(sql`
    WITH bookmark_page AS MATERIALIZED (
      SELECT b.id FROM bookmarks b
      ${cursorCondition}
      ${orderBy}
      LIMIT ${EXPORT_PAGE_SIZE + 1}
    )
    SELECT b.id, b.created_at, b.title, b.visibility, b.url, b.description,
      b.icon_url, b.sort_order, b.category_id, c.slug AS category_slug, b.archived_at, b.deleted_at,
      COALESCE(json_group_array(CASE WHEN t.id IS NULL THEN NULL ELSE t.name END), '[]') AS tag_names
    FROM bookmarks b
    INNER JOIN bookmark_page page ON page.id = b.id
    LEFT JOIN bookmark_tags bt ON bt.bookmark_id = b.id
    LEFT JOIN tags t ON t.id = bt.tag_id
    LEFT JOIN categories c ON c.id = b.category_id
    GROUP BY b.id
    ${orderBy}
  `);
  const hasMore = rows.length > EXPORT_PAGE_SIZE;
  const slice = hasMore ? rows.slice(0, EXPORT_PAGE_SIZE) : rows;
  log?.count('bookmarksRead', slice.length);
  const last = slice[slice.length - 1];
  return {
    rows: slice.map((row) => ({
      id: row.id,
      categoryId: row.category_id,
      bookmark: toTransferBookmark(row),
    })),
    nextCursor:
      hasMore && last ? encodeListCursor({ createdAt: last.created_at, id: last.id }) : null,
  };
}

function streamText(chunks: AsyncGenerator<string>, log?: TransferLog): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let cancelled = false;
  return new ReadableStream({
    async pull(controller) {
      try {
        const { value, done } = await chunks.next();
        if (cancelled) return;
        if (done) {
          log?.finish('success');
          controller.close();
        } else controller.enqueue(encoder.encode(value));
      } catch (error) {
        if (cancelled) return;
        log?.finish('failed', error);
        controller.error(error);
      }
    },
    async cancel() {
      cancelled = true;
      log?.finish('cancelled');
      await chunks.return('');
    },
  });
}

async function* jsonExport(
  db: Db,
  categoriesList: ExportCategory[],
  log?: TransferLog,
): AsyncGenerator<string> {
  const idToSlug = new Map(categoriesList.map((category) => [category.id, category.slug]));
  const exportedCategories: TransferCategory[] = categoriesList.map((category) => ({
    name: category.name,
    visibility: category.visibility,
    ...(category.systemKey ? { systemKey: category.systemKey } : {}),
    slug: category.slug,
    icon: category.icon,
    parentSlug: category.parentId !== null ? (idToSlug.get(category.parentId) ?? null) : null,
  }));
  yield `{"version":2,"exportedAt":${JSON.stringify(new Date().toISOString())},"categories":${JSON.stringify(exportedCategories)},"bookmarks":[`;
  let cursor: string | undefined;
  let first = true;
  do {
    const page = await readExportPage(db, cursor, log);
    if (page.rows.length > 0) {
      yield `${first ? '' : ','}${page.rows.map((entry) => JSON.stringify(entry.bookmark)).join(',')}`;
      first = false;
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  yield ']}\n';
}

async function* htmlExport(
  db: Db,
  categoriesList: ExportCategory[],
  log?: TransferLog,
): AsyncGenerator<string> {
  // 全表按固定页宽读取后在内存按分类分桶并按 (sortOrder, id) 正序排列，彻底消除按分类 N+1 查询。
  const byCategory = new Map<number | null, Array<{ id: number; bookmark: TransferBookmark }>>();
  let cursor: string | undefined;
  do {
    const page = await readExportPage(db, cursor, log);
    for (const entry of page.rows) {
      const bucket = byCategory.get(entry.categoryId);
      if (bucket) bucket.push({ id: entry.id, bookmark: entry.bookmark });
      else byCategory.set(entry.categoryId, [{ id: entry.id, bookmark: entry.bookmark }]);
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor);

  const sortBucket = (items: Array<{ id: number; bookmark: TransferBookmark }>) =>
    items.sort((a, b) => (a.bookmark.sortOrder ?? 0) - (b.bookmark.sortOrder ?? 0) || a.id - b.id);

  type Node = { category: ExportCategory; children: Node[] };
  const nodes = new Map(
    categoriesList.map((category) => [category.id, { category, children: [] as Node[] }]),
  );
  const roots: Node[] = [];
  for (const category of categoriesList) {
    const node = nodes.get(category.id)!;
    const parent = category.parentId === null ? undefined : nodes.get(category.parentId);
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }

  function* folder(node: Node, indent: string): Generator<string> {
    yield `${serializeHtmlFolderStart(node.category.name, indent)}\n`;
    const items = byCategory.get(node.category.id);
    if (items && items.length > 0) {
      sortBucket(items);
      yield `${items.map((entry) => serializeHtmlBookmark(entry.bookmark, `${indent}    `)).join('\n')}\n`;
    }
    for (const child of node.children) yield* folder(child, `${indent}    `);
    yield `${serializeHtmlFolderEnd(indent)}\n`;
  }

  yield `${HTML_EXPORT_HEADER}\n`;
  for (const root of roots) yield* folder(root, '    ');

  const uncategorized = byCategory.get(null);
  if (uncategorized && uncategorized.length > 0) {
    sortBucket(uncategorized);
    yield `${serializeHtmlFolderStart('未分类', '    ')}\n`;
    yield `${uncategorized.map((entry) => serializeHtmlBookmark(entry.bookmark, '        ')).join('\n')}\n`;
    yield `${serializeHtmlFolderEnd('    ')}\n`;
  }
  yield '</DL><p>\n';
}

export async function exportTransferStream(
  db: Db,
  format: ExportFormat,
  log?: TransferLog,
): Promise<ReadableStream<Uint8Array>> {
  log?.format(format);
  log?.phase('categories');
  try {
    const categoriesList = await readExportCategories(db);
    log?.count('categoriesRead', categoriesList.length);
    log?.phase('stream');
    return streamText(
      format === 'json' ? jsonExport(db, categoriesList, log) : htmlExport(db, categoriesList, log),
      log,
    );
  } catch (error) {
    log?.finish('failed', error);
    throw error;
  }
}
