import type { TransferLog } from '../observability';
import type {
  CategoryRef,
  ExistingImportBookmarkMatch,
  ExistingImportCategory,
  ImportCategoryMaxOrder,
  ImportDbSnapshot,
} from '../transfer/plan';
import type { ImportStrategy, ImportSummary, TransferData } from '../transfer/types';
import type { Db } from '../types';

import { eq, inArray, sql } from 'drizzle-orm';

import { bookmarks, categories } from '../schema';
import { needsExistingCommonEmptyCheck, planTransferImport } from '../transfer/plan';
import { normalizeUrl } from '../url';
import { withBookmarkTagWrites } from './bookmark-tags';

// D1 limits the number of bound parameters per statement. Each bookmark insert
// binds eleven values (including category_id, sort_order, and visibility), so eight rows stay well
// below the limit (8 * 11 = 88). Category inserts bind six values per row, so fifteen rows = 90 params.
const INSERT_CHUNK_SIZE = 8;
const CATEGORY_INSERT_CHUNK_SIZE = 15;
const UPDATE_CHUNK_SIZE = 25;
const MATCH_CHUNK_SIZE = 90;

function chunks<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size));
  }
  return result;
}

async function readImportMatches(
  db: Db,
  data: TransferData,
): Promise<ExistingImportBookmarkMatch[]> {
  const activeUrls = new Set(
    data.bookmarks
      .filter((bookmark) => bookmark.deletedAt == null)
      .map((bookmark) => normalizeUrl(bookmark.url)),
  );
  const deletedUrls = new Set(
    data.bookmarks
      .filter((bookmark) => bookmark.deletedAt != null)
      .map((bookmark) => normalizeUrl(bookmark.url)),
  );
  if (!activeUrls.size && !deletedUrls.size) return [];
  const projection = sql`SELECT b.id, b.category_id AS categoryId, b.url_normalized AS urlNormalized, b.url,
    b.created_at AS addedAt, b.deleted_at AS deletedAt, b.visibility FROM bookmarks b`;
  const matches: ExistingImportBookmarkMatch[] = [];
  for (const [urls, status] of [
    [activeUrls, sql`b.deleted_at IS NULL`],
    [deletedUrls, sql`b.deleted_at IS NOT NULL`],
  ] as const) {
    for (const batch of chunks([...urls], MATCH_CHUNK_SIZE)) {
      matches.push(
        ...(await db.all<ExistingImportBookmarkMatch>(
          sql`${projection} WHERE ${status} AND ${inArray(sql`b.url_normalized`, batch)}`,
        )),
      );
    }
  }
  // Old records may predate normalized URLs; only this exceptional subset needs normalization.
  const legacy = await db.all<ExistingImportBookmarkMatch>(
    sql`${projection} WHERE b.url_normalized = ''`,
  );
  matches.push(
    ...legacy.filter((row) =>
      (row.deletedAt === null ? activeUrls : deletedUrls).has(normalizeUrl(row.url)),
    ),
  );
  return matches;
}

async function readExistingCategories(db: Db): Promise<ExistingImportCategory[]> {
  return db
    .select({
      id: categories.id,
      slug: categories.slug,
      parentId: categories.parentId,
      visibility: categories.visibility,
      sortOrder: categories.sortOrder,
      systemKey: categories.systemKey,
    })
    .from(categories);
}

async function readExistingCommonIsEmpty(db: Db, commonId: number): Promise<boolean> {
  const [usage] = await db.all<{ used: number }>(sql`
    SELECT (
      EXISTS (SELECT 1 FROM bookmarks WHERE category_id = ${commonId}) OR
      EXISTS (SELECT 1 FROM categories WHERE parent_id = ${commonId})
    ) AS used
  `);
  return Number(usage?.used ?? 0) === 0;
}

async function readBookmarkMaxOrders(db: Db): Promise<ImportCategoryMaxOrder[]> {
  return db.all<ImportCategoryMaxOrder>(sql`
    SELECT category_id AS categoryId, MAX(sort_order) AS maxOrder
    FROM bookmarks
    GROUP BY category_id
  `);
}

function resolveCategoryRefId(
  ref: CategoryRef | null,
  createdSlugToId: Map<string, number>,
): number | null {
  if (ref === null) return null;
  if (ref.kind === 'existing') return ref.id;
  return createdSlugToId.get(ref.slug) ?? null;
}

export async function importTransferData(
  db: Db,
  data: TransferData,
  strategy: ImportStrategy,
  log?: TransferLog,
): Promise<ImportSummary> {
  log?.phase('match');
  const [matchedBookmarks, existingCategories, bookmarkMaxOrders] = await Promise.all([
    readImportMatches(db, data),
    readExistingCategories(db),
    data.bookmarks.length > 0 ? readBookmarkMaxOrders(db) : Promise.resolve([]),
  ]);
  log?.count('matchedRecords', matchedBookmarks.length);

  const commonCandidate = needsExistingCommonEmptyCheck(data, existingCategories);
  const existingCommonIsEmpty = commonCandidate
    ? await readExistingCommonIsEmpty(db, commonCandidate.id)
    : false;

  const snapshot: ImportDbSnapshot = {
    categories: existingCategories,
    existingCommonIsEmpty,
    matchedBookmarks,
    bookmarkMaxOrders,
  };

  log?.phase('categories');
  const plan = planTransferImport(snapshot, data, strategy);

  if (plan.promoteCommonToPrivateId !== null) {
    await db
      .update(categories)
      .set({ visibility: 'private', updatedAt: sql`CURRENT_TIMESTAMP` })
      .where(eq(categories.id, plan.promoteCommonToPrivateId));
  }

  const createdSlugToId = new Map<string, number>();
  for (const wave of plan.categoryWaves) {
    for (const batch of chunks(wave, CATEGORY_INSERT_CHUNK_SIZE)) {
      const created = await db
        .insert(categories)
        .values(
          batch.map((entry) => ({
            name: entry.name,
            slug: entry.slug,
            parentId: resolveCategoryRefId(entry.parentRef, createdSlugToId),
            icon: entry.icon,
            sortOrder: entry.sortOrder,
            visibility: entry.visibility,
          })),
        )
        .returning({ id: categories.id, slug: categories.slug });
      for (const row of created) createdSlugToId.set(row.slug, row.id);
      log?.count('categoriesCreated', created.length);
    }
  }

  await withBookmarkTagWrites(
    db,
    async (replaceTags) => {
      for (const chunk of chunks(plan.bookmarkInserts, INSERT_CHUNK_SIZE)) {
        log?.phase('insert-bookmarks');
        const created = await db
          .insert(bookmarks)
          .values(
            chunk.map((item) => ({
              title: item.title,
              url: item.url,
              description: item.description,
              iconUrl: item.iconUrl,
              sortOrder: item.sortOrder,
              categoryId: resolveCategoryRefId(item.categoryRef, createdSlugToId),
              visibility: item.visibility,
              archivedAt: item.archivedAt,
              deletedAt: item.deletedAt,
              createdAt: item.addedAt,
              urlNormalized: item.urlNormalized,
            })),
          )
          .returning({ id: bookmarks.id })
          .catch((error) => {
            log?.failure(error);
            throw error;
          });
        log?.count('bookmarksCreated', created.length);
        await replaceTags(
          created.map((row, index) => ({
            bookmarkId: row.id,
            names: chunk[index].tags,
          })),
        );
      }
    },
    () => log?.phase('tags'),
  );

  await withBookmarkTagWrites(
    db,
    async (replaceTags) => {
      for (const chunk of chunks(plan.bookmarkUpdates, UPDATE_CHUNK_SIZE)) {
        log?.phase('update-bookmarks');
        const statements = chunk.map((item) => {
          const categoryId = resolveCategoryRefId(item.categoryRef, createdSlugToId);
          return db
            .update(bookmarks)
            .set(
              item.isHtmlImport
                ? {
                    title: item.title,
                    ...(item.description !== undefined && item.description !== null
                      ? { description: item.description }
                      : {}),
                    ...(item.iconUrl ? { iconUrl: item.iconUrl } : {}),
                    categoryId,
                    ...(item.visibility !== undefined ? { visibility: item.visibility } : {}),
                    updatedAt: sql`CURRENT_TIMESTAMP`,
                  }
                : {
                    title: item.title,
                    description: item.description ?? null,
                    iconUrl: item.iconUrl ?? null,
                    ...(item.sortOrder !== undefined ? { sortOrder: item.sortOrder } : {}),
                    categoryId,
                    ...(item.visibility !== undefined ? { visibility: item.visibility } : {}),
                    archivedAt: item.archivedAt ?? null,
                    deletedAt: item.deletedAt ?? null,
                    updatedAt: sql`CURRENT_TIMESTAMP`,
                  },
            )
            .where(eq(bookmarks.id, item.id));
        });
        await db
          .batch(statements as [(typeof statements)[number], ...typeof statements])
          .catch((error) => {
            log?.failure(error);
            throw error;
          });
        log?.count('bookmarksUpdated', chunk.length);
        await replaceTags(chunk.map((item) => ({ bookmarkId: item.id, names: item.tags })));
      }
    },
    () => log?.phase('tags'),
  );

  log?.count('bookmarksSkipped', plan.summary.bookmarksSkipped);
  return plan.summary;
}
