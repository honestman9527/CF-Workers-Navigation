import type { CategorySystemKey, Visibility } from '../../shared/api/types';

import type { ImportStrategy, ImportSummary, TransferBookmark, TransferData } from './types';

import { UNCATEGORIZED_SLUG } from '../../shared/api/types';
import { COMMON_CATEGORY_SYSTEM_KEY, MAX_CATEGORY_DEPTH } from '../../shared/category-rules';
import { ServiceError } from '../services/errors';
import { slugify } from '../slug';
import { normalizeUrl } from '../url';
import {
  computeBookmarkEffectiveVisibility,
  resolveCategoryEffectiveVisibilities,
  resolveCategoryHierarchy,
  solidifyOptionalVisibility,
  solidifyVisibility,
  type CategoryVisibilityNode,
} from '../visibility-rules';
import { normalizeSqliteTimestamp } from './time';

export type ExistingImportCategory = {
  id: number;
  slug: string;
  parentId: number | null;
  visibility: Visibility;
  sortOrder: number;
  systemKey: string | null;
};

export type ExistingImportBookmarkMatch = {
  id: number;
  categoryId: number | null;
  urlNormalized: string;
  url: string;
  addedAt: string;
  deletedAt: string | null;
  visibility: Visibility;
  /** 可选；若未提供则由规划器根据 snapshot.categories 精确推导。 */
  effectiveVisibility?: Visibility;
};

export type ImportCategoryMaxOrder = {
  categoryId: number | null;
  maxOrder: number | null;
};

export type ImportDbSnapshot = {
  categories: ReadonlyArray<ExistingImportCategory>;
  /** 当目标库存在内置「常用」且其下无任何书签和子分类时为 true。 */
  existingCommonIsEmpty: boolean;
  matchedBookmarks: ReadonlyArray<ExistingImportBookmarkMatch>;
  bookmarkMaxOrders: ReadonlyArray<ImportCategoryMaxOrder>;
};

export type CategoryRef = { kind: 'existing'; id: number } | { kind: 'new'; slug: string };

export type PlannedCategoryCreate = {
  name: string;
  slug: string;
  parentRef: CategoryRef | null;
  icon: string | null;
  sortOrder: number;
  visibility: Visibility;
};

export type PlannedBookmarkInsert = {
  title: string;
  url: string;
  urlNormalized: string;
  description: string | null;
  iconUrl: string | null;
  sortOrder: number;
  categoryRef: CategoryRef | null;
  visibility: Visibility;
  archivedAt: string | null;
  deletedAt: string | null;
  addedAt?: string;
  tags: string[];
};

export type PlannedBookmarkUpdate = {
  id: number;
  isHtmlImport: boolean;
  title: string;
  description?: string | null;
  iconUrl?: string | null;
  sortOrder?: number;
  categoryRef: CategoryRef | null;
  visibility?: Visibility;
  archivedAt?: string | null;
  deletedAt?: string | null;
  tags?: string[];
};

export type TransferImportPlan = {
  /** 当灾难恢复到空库（或内置「常用」为空）且备份内置「常用」为私有时，需将其显式升级为私有。 */
  promoteCommonToPrivateId: number | null;
  /** 拓扑分波后的待新建分类列表（先根或依赖已有父级的分类，再依赖新建根的子分类）。 */
  categoryWaves: PlannedCategoryCreate[][];
  bookmarkInserts: PlannedBookmarkInsert[];
  bookmarkUpdates: PlannedBookmarkUpdate[];
  summary: ImportSummary;
};

type NormalizedBackupCategory = {
  name: string;
  slug: string;
  icon: string | null;
  parentSlug: string | null;
  visibility: Visibility;
  systemKey?: CategorySystemKey | null;
};

function normalizeBackupCategories(data: TransferData): Map<string, NormalizedBackupCategory> {
  const bySlug = new Map<string, NormalizedBackupCategory>();
  for (const raw of data.categories ?? []) {
    const name = raw.name.trim();
    const rawSlug = raw.slug?.trim();
    const slug = (rawSlug ? slugify(rawSlug) : slugify(name)).slice(0, 64);
    if (!slug || slug === UNCATEGORIZED_SLUG || bySlug.has(slug)) continue;
    const rawParentSlug = raw.parentSlug?.trim();
    bySlug.set(slug, {
      name,
      slug,
      visibility: raw.visibility ?? 'private',
      systemKey: raw.systemKey,
      icon: raw.icon ?? null,
      parentSlug: rawParentSlug ? slugify(rawParentSlug).slice(0, 64) || null : null,
    });
  }
  return bySlug;
}

function findMappedCommonEntry(
  bySlug: Map<string, NormalizedBackupCategory>,
  existingCommon: ExistingImportCategory | undefined,
): { backupHasSystemCommon: boolean; mappedCommonEntry?: NormalizedBackupCategory } {
  const entries = [...bySlug.values()];
  const backupHasSystemCommon = entries.some(
    (entry) => entry.systemKey === COMMON_CATEGORY_SYSTEM_KEY,
  );
  if (!existingCommon) return { backupHasSystemCommon };
  const mappedCommonEntry = backupHasSystemCommon
    ? entries.find((entry) => entry.systemKey === COMMON_CATEGORY_SYSTEM_KEY)
    : entries.find(
        (entry) => entry.parentSlug === null && (entry.slug === 'common' || entry.slug === '常用'),
      );
  return { backupHasSystemCommon, mappedCommonEntry };
}

/** 轻量预判：本次导入是否可能将公开内置「常用」升级为私有，供执行器决定是否需要检查空状态。 */
export function needsExistingCommonEmptyCheck(
  data: TransferData,
  existingCategories: ReadonlyArray<ExistingImportCategory>,
): ExistingImportCategory | null {
  const existingCommon = existingCategories.find(
    (row) => row.systemKey === COMMON_CATEGORY_SYSTEM_KEY,
  );
  if (!existingCommon || existingCommon.visibility !== 'public') return null;
  const bySlug = normalizeBackupCategories(data);
  const { mappedCommonEntry } = findMappedCommonEntry(bySlug, existingCommon);
  if (mappedCommonEntry && mappedCommonEntry.visibility === 'private') {
    return existingCommon;
  }
  return null;
}

function assertNoCycles(parentSlugs: Map<string, string | null>): void {
  const checked = new Set<string>();
  for (const slug of parentSlugs.keys()) {
    const seen = new Set<string>();
    let current: string | null = slug;
    while (current && parentSlugs.has(current) && !checked.has(current)) {
      if (seen.has(current)) {
        throw new ServiceError(400, 'validation_error', '分类层级不能形成循环');
      }
      seen.add(current);
      current = parentSlugs.get(current) ?? null;
    }
    for (const visited of seen) checked.add(visited);
  }
}

function categoryRefKey(ref: CategoryRef | null): string {
  if (ref === null) return 'null';
  return ref.kind === 'existing' ? `existing:${ref.id}` : `new:${ref.slug}`;
}

function liveKey(ref: CategoryRef | null, urlNormalized: string): string {
  return `${categoryRefKey(ref)}:${urlNormalized}`;
}

const canonicalTime = (value?: string | null): string | null =>
  value == null ? null : (normalizeSqliteTimestamp(value) ?? value);

function deletedKey(url: string, deletedAt: string, addedAt?: string | null): string {
  return JSON.stringify([url, canonicalTime(deletedAt), canonicalTime(addedAt)]);
}

/**
 * 零数据库 I/O 的纯内存备份导入规划器：
 * 输入目标库最小快照、解析后的备份数据与冲突策略，
 * 输出确定性的内置分类权限升级、分波分类新增、书签新增/更新批次与统计摘要。
 */
export function planTransferImport(
  snapshot: ImportDbSnapshot,
  data: TransferData,
  strategy: ImportStrategy,
): TransferImportPlan {
  const isHtmlImport = data.sourceFormat === 'html';
  const summary: ImportSummary = {
    categoriesFlattened: 0,
    bookmarksCreated: 0,
    bookmarksSkipped: 0,
    bookmarksUpdated: 0,
    errors: [],
  };

  // 1. 回收站记录多重集匹配（先精确匹配含 addedAt 的条目，再匹配历史缺省 addedAt 条目）
  const existingCategoryEffectiveBefore = resolveCategoryEffectiveVisibilities(
    snapshot.categories.map((row) => ({
      key: row.id,
      parentKey: row.parentId,
      visibility: row.visibility,
    })),
  );
  const existingById = new Map<
    number,
    ExistingImportBookmarkMatch & { resolvedEffectiveVisibility: Visibility }
  >();
  const deletedByIdentity = new Map<string, number[]>();
  const deletedByUrlAndTime = new Map<string, number[]>();
  const addDeleted = (index: Map<string, number[]>, key: string, id: number) => {
    const ids = index.get(key);
    if (ids) ids.push(id);
    else index.set(key, [id]);
  };
  for (const row of snapshot.matchedBookmarks) {
    const resolvedEffectiveVisibility =
      row.effectiveVisibility ??
      computeBookmarkEffectiveVisibility(
        row.visibility,
        row.categoryId !== null ? existingCategoryEffectiveBefore.get(row.categoryId) : 'public',
      );
    existingById.set(row.id, { ...row, resolvedEffectiveVisibility });
    if (row.deletedAt === null) continue;
    const normalized = row.urlNormalized || normalizeUrl(row.url);
    addDeleted(deletedByIdentity, deletedKey(normalized, row.deletedAt, row.addedAt), row.id);
    addDeleted(deletedByUrlAndTime, deletedKey(normalized, row.deletedAt), row.id);
  }

  const consumedDeleted = new Set<number>();
  const takeDeleted = (normalized: string, bookmark: TransferBookmark): number | undefined => {
    const key = deletedKey(normalized, bookmark.deletedAt!, bookmark.addedAt);
    const ids = (bookmark.addedAt != null ? deletedByIdentity : deletedByUrlAndTime).get(key);
    while (ids?.length) {
      const id = ids.pop()!;
      if (!consumedDeleted.has(id)) {
        consumedDeleted.add(id);
        return id;
      }
    }
    return undefined;
  };
  const deletedMatches = new Map<number, number>();
  for (const hasAddedAt of [true, false]) {
    for (const [index, bookmark] of data.bookmarks.entries()) {
      if (bookmark.deletedAt == null || (bookmark.addedAt != null) !== hasAddedAt) continue;
      const id = takeDeleted(normalizeUrl(bookmark.url), bookmark);
      if (id !== undefined) deletedMatches.set(index, id);
    }
  }

  // 2. 分类规划：内置「常用」映射、引用校验、双树环检测、超两层拍平与权限固化
  const bySlug = normalizeBackupCategories(data);
  const existingCommon = snapshot.categories.find(
    (row) => row.systemKey === COMMON_CATEGORY_SYSTEM_KEY,
  );
  const { backupHasSystemCommon, mappedCommonEntry } = findMappedCommonEntry(
    bySlug,
    existingCommon,
  );

  const existingSlugs = new Set(snapshot.categories.map((row) => row.slug));
  const idToSlug = new Map(snapshot.categories.map((row) => [row.id, row.slug]));
  const slugToRef = new Map<string, CategoryRef>();
  for (const row of snapshot.categories) {
    slugToRef.set(row.slug, { kind: 'existing', id: row.id });
  }

  const mergedParents = new Map<string, string | null>(
    snapshot.categories.map((row) => [
      row.slug,
      row.parentId === null ? null : (idToSlug.get(row.parentId) ?? null),
    ]),
  );
  if (existingCommon && mappedCommonEntry) {
    existingSlugs.add(mappedCommonEntry.slug);
    mergedParents.set(mappedCommonEntry.slug, null);
    slugToRef.set(mappedCommonEntry.slug, { kind: 'existing', id: existingCommon.id });
  }
  for (const entry of bySlug.values()) {
    if (!existingSlugs.has(entry.slug)) {
      mergedParents.set(entry.slug, entry.parentSlug);
    }
  }

  if (data.version === 2) {
    for (const entry of bySlug.values()) {
      if (entry.parentSlug && !mergedParents.has(entry.parentSlug)) {
        throw new ServiceError(400, 'validation_error', '备份引用了不存在的父分类');
      }
    }
    for (const bookmark of data.bookmarks) {
      const normalizedBookmarkSlug = bookmark.categorySlug
        ? slugify(bookmark.categorySlug.trim()).slice(0, 64)
        : '';
      if (
        bookmark.categorySlug &&
        (!normalizedBookmarkSlug || !mergedParents.has(normalizedBookmarkSlug))
      ) {
        throw new ServiceError(400, 'validation_error', '备份引用了不存在的分类');
      }
    }
  }

  const backupParents = new Map<string, string | null>(
    [...bySlug.values()].map((entry) => [entry.slug, entry.parentSlug]),
  );
  // 同时校验原备份分类树与合并树，防止已存在分类遮蔽备份内部的环。
  assertNoCycles(backupParents);
  assertNoCycles(mergedParents);

  const backupEffectiveVisibility = resolveCategoryEffectiveVisibilities(
    [...bySlug.values()].map((entry) => ({
      key: entry.slug,
      parentKey: entry.parentSlug,
      visibility: entry.visibility,
    })),
  );

  // 空库或目标内置「常用」尚无书签与子分类时，同步备份中内置「常用」的私有权限。
  const promoteCommonToPrivateId =
    existingCommon &&
    mappedCommonEntry &&
    mappedCommonEntry.visibility === 'private' &&
    existingCommon.visibility === 'public' &&
    snapshot.existingCommonIsEmpty
      ? existingCommon.id
      : null;

  const existingVisibilityAfterPromote = new Map<number, Visibility>(
    snapshot.categories.map((row) => [
      row.id,
      row.id === promoteCommonToPrivateId ? 'private' : row.visibility,
    ]),
  );

  // 在修改任何父级或固化可见性之前，基于原始合并树计算根、深度与有效权限。
  const mergedOwnVisibility = new Map<string, Visibility>(
    snapshot.categories.map((row) => [row.slug, existingVisibilityAfterPromote.get(row.id)!]),
  );
  if (existingCommon && mappedCommonEntry) {
    mergedOwnVisibility.set(
      mappedCommonEntry.slug,
      existingVisibilityAfterPromote.get(existingCommon.id)!,
    );
  }
  for (const entry of bySlug.values()) {
    if (!existingSlugs.has(entry.slug)) {
      mergedOwnVisibility.set(entry.slug, entry.visibility);
    }
  }

  const mergedHierarchy = resolveCategoryHierarchy(
    [...mergedParents.entries()].map(([slug, parentSlug]) => ({
      key: slug,
      parentKey: parentSlug,
      visibility: mergedOwnVisibility.get(slug) ?? 'public',
    })),
  );

  let categoriesFlattened = 0;
  const promoted = new Set<string>();
  const plannedCategoriesBySlug = new Map<string, NormalizedBackupCategory>();
  for (const rawEntry of bySlug.values()) {
    if (existingSlugs.has(rawEntry.slug)) continue;
    const entry: NormalizedBackupCategory = { ...rawEntry };
    const original = mergedHierarchy.get(entry.slug)!;
    const backupEff = backupEffectiveVisibility.get(entry.slug) ?? 'public';
    if (original.depth > MAX_CATEGORY_DEPTH) {
      const sourceEff: Visibility =
        original.effectiveVisibility === 'private' || backupEff === 'private'
          ? 'private'
          : 'public';
      const rootEff = mergedOwnVisibility.get(original.root) ?? 'public';
      entry.parentSlug = original.root;
      entry.visibility = solidifyVisibility({
        currentVisibility: entry.visibility,
        sourceEffectiveVisibility: sourceEff,
        targetParentEffectiveVisibility: rootEff,
      });
      promoted.add(entry.slug);
      categoriesFlattened += 1;
    } else {
      const parentEff = entry.parentSlug
        ? (mergedHierarchy.get(entry.parentSlug)?.effectiveVisibility ?? 'public')
        : 'public';
      entry.visibility = solidifyVisibility({
        currentVisibility: entry.visibility,
        sourceEffectiveVisibility: backupEff,
        targetParentEffectiveVisibility: parentEff,
      });
    }
    plannedCategoriesBySlug.set(entry.slug, entry);
    slugToRef.set(entry.slug, { kind: 'new', slug: entry.slug });
  }
  summary.categoriesFlattened = categoriesFlattened;

  // 生成分波拓扑排序的待创建分类批次
  const existingMaxSortOrder = snapshot.categories.reduce(
    (max, row) => Math.max(max, row.sortOrder),
    -1,
  );
  const toCreate = [...plannedCategoriesBySlug.values()]
    .sort((a, b) => Number(promoted.has(a.slug)) - Number(promoted.has(b.slug)))
    .map((entry, index) => ({
      entry,
      sortOrder: existingMaxSortOrder + 1 + index,
    }));

  const knownSlugs = new Set<string>(existingSlugs);
  const categoryWaves: PlannedCategoryCreate[][] = [];
  let remaining = toCreate;
  while (remaining.length > 0) {
    const ready: typeof remaining = [];
    const deferred: typeof remaining = [];
    for (const item of remaining) {
      const parentSlug = item.entry.parentSlug;
      const parentKnown = !parentSlug || knownSlugs.has(parentSlug) || !bySlug.has(parentSlug);
      if (parentKnown) ready.push(item);
      else deferred.push(item);
    }
    const waveItems = ready.length > 0 ? ready : deferred;
    categoryWaves.push(
      waveItems.map(({ entry, sortOrder }) => ({
        name: entry.name,
        slug: entry.slug,
        parentRef: entry.parentSlug ? (slugToRef.get(entry.parentSlug) ?? null) : null,
        icon: entry.icon,
        sortOrder,
        visibility: entry.visibility,
      })),
    );
    for (const item of waveItems) knownSlugs.add(item.entry.slug);
    remaining = ready.length > 0 ? deferred : [];
  }

  // 3. 计算最终分类树（已有 + 升级后内置常用 + 新建分类）的精确有效权限
  const finalCategoryNodes: CategoryVisibilityNode<string>[] = [
    ...snapshot.categories.map((row) => ({
      key: categoryRefKey({ kind: 'existing', id: row.id }),
      parentKey:
        row.parentId !== null ? categoryRefKey({ kind: 'existing', id: row.parentId }) : null,
      visibility: existingVisibilityAfterPromote.get(row.id)!,
    })),
    ...[...plannedCategoriesBySlug.values()].map((entry) => {
      const parentRef = entry.parentSlug ? (slugToRef.get(entry.parentSlug) ?? null) : null;
      return {
        key: categoryRefKey({ kind: 'new', slug: entry.slug }),
        parentKey: parentRef !== null ? categoryRefKey(parentRef) : null,
        visibility: entry.visibility,
      };
    }),
  ];
  const finalCategoryEffectiveVisibility = resolveCategoryEffectiveVisibilities(finalCategoryNodes);

  // 4. 书签目标分类解析、权限固化、旧版置顶合成副本与冲突策略裁决
  const resolveCategoryRef = (bookmark: TransferBookmark): CategoryRef | null => {
    const slug = bookmark.categorySlug ? slugify(bookmark.categorySlug).slice(0, 64) : '';
    return slug ? (slugToRef.get(slug) ?? null) : null;
  };

  const solidifyBackupBookmark = (
    bookmark: TransferBookmark,
    targetRef: CategoryRef | null,
  ): TransferBookmark => {
    const slug = bookmark.categorySlug ? slugify(bookmark.categorySlug).slice(0, 64) : '';
    const sourceBackupEff = slug ? (backupEffectiveVisibility.get(slug) ?? 'public') : 'public';
    const targetEff =
      targetRef !== null
        ? (finalCategoryEffectiveVisibility.get(categoryRefKey(targetRef)) ?? 'public')
        : 'public';
    const nextVisibility = solidifyOptionalVisibility({
      currentVisibility: bookmark.visibility,
      sourceEffectiveVisibility: sourceBackupEff,
      targetParentEffectiveVisibility: targetEff,
    });
    if (nextVisibility === bookmark.visibility) return bookmark;
    return { ...bookmark, visibility: nextVisibility };
  };

  // 非删除书签按「目标分类 + 规范化 URL」去重，支持同一 URL 存在于多个分类。
  const existingLive = new Map<string, number>();
  for (const row of snapshot.matchedBookmarks) {
    if (row.deletedAt !== null) continue;
    const normalized = row.urlNormalized || normalizeUrl(row.url);
    const ref: CategoryRef | null =
      row.categoryId !== null ? { kind: 'existing', id: row.categoryId } : null;
    existingLive.set(liveKey(ref, normalized), row.id);
  }

  type ImportEntry = {
    index: number;
    bookmark: TransferBookmark;
    categoryRef: CategoryRef | null;
    synthetic?: boolean;
  };
  const entriesToProcess: ImportEntry[] = data.bookmarks.map((bookmark, index) => {
    const categoryRef = resolveCategoryRef(bookmark);
    return {
      index,
      bookmark: solidifyBackupBookmark(bookmark, categoryRef),
      categoryRef,
    };
  });

  if (!backupHasSystemCommon && existingCommon !== undefined) {
    const commonRef: CategoryRef = { kind: 'existing', id: existingCommon.id };
    const commonEff = finalCategoryEffectiveVisibility.get(categoryRefKey(commonRef)) ?? 'public';
    for (const [index, originalBookmark] of data.bookmarks.entries()) {
      if (
        originalBookmark.isPinned !== true ||
        originalBookmark.deletedAt != null ||
        originalBookmark.archivedAt != null
      ) {
        continue;
      }
      const sourceCategoryRef = resolveCategoryRef(originalBookmark);
      if (sourceCategoryRef?.kind === 'existing' && sourceCategoryRef.id === existingCommon.id) {
        continue;
      }
      const sourceSlug = originalBookmark.categorySlug
        ? slugify(originalBookmark.categorySlug).slice(0, 64)
        : '';
      const sourceBackupEff = sourceSlug
        ? (backupEffectiveVisibility.get(sourceSlug) ?? 'public')
        : 'public';
      const sourceTargetEff =
        sourceCategoryRef !== null
          ? (finalCategoryEffectiveVisibility.get(categoryRefKey(sourceCategoryRef)) ?? 'public')
          : 'public';
      const sourceEffective: Visibility =
        originalBookmark.visibility === 'private' ||
        sourceBackupEff === 'private' ||
        sourceTargetEff === 'private'
          ? 'private'
          : 'public';
      const syntheticVisibility = solidifyVisibility({
        currentVisibility: originalBookmark.visibility ?? 'private',
        sourceEffectiveVisibility: sourceEffective,
        targetParentEffectiveVisibility: commonEff,
      });
      entriesToProcess.push({
        index,
        bookmark: {
          ...originalBookmark,
          sortOrder: undefined,
          visibility: syntheticVisibility,
        },
        categoryRef: commonRef,
        synthetic: true,
      });
    }
  }

  const rawInserts: Array<{ bookmark: TransferBookmark; categoryRef: CategoryRef | null }> = [];
  const bookmarkUpdates: PlannedBookmarkUpdate[] = [];

  for (const entry of entriesToProcess) {
    let bookmark = entry.bookmark;
    const targetRef = entry.categoryRef;
    const normalized = normalizeUrl(bookmark.url);
    const isDeleted = bookmark.deletedAt !== undefined && bookmark.deletedAt !== null;
    const key = liveKey(targetRef, normalized);
    const id = isDeleted ? deletedMatches.get(entry.index) : existingLive.get(key);
    if (id === -1) {
      if (!entry.synthetic) summary.bookmarksSkipped += 1;
      continue;
    }
    if (id !== undefined) {
      if (!isDeleted) existingLive.set(key, -1);
      if (entry.synthetic) continue;
      if (strategy === 'update') {
        if (bookmark.visibility === undefined) {
          const current = existingById.get(id)!;
          const targetEff =
            targetRef !== null
              ? (finalCategoryEffectiveVisibility.get(categoryRefKey(targetRef)) ?? 'public')
              : 'public';
          bookmark = {
            ...bookmark,
            visibility: solidifyVisibility({
              currentVisibility: current.visibility,
              sourceEffectiveVisibility: current.resolvedEffectiveVisibility,
              targetParentEffectiveVisibility: targetEff,
            }),
          };
        }
        bookmarkUpdates.push({
          id,
          isHtmlImport,
          title: bookmark.title,
          description: bookmark.description,
          iconUrl: bookmark.iconUrl,
          sortOrder: bookmark.sortOrder,
          categoryRef: targetRef,
          visibility: bookmark.visibility,
          archivedAt: bookmark.archivedAt,
          deletedAt: bookmark.deletedAt,
          tags: bookmark.tags,
        });
        summary.bookmarksUpdated += 1;
      } else {
        summary.bookmarksSkipped += 1;
      }
      continue;
    }
    rawInserts.push({ bookmark, categoryRef: targetRef });
    if (!isDeleted) existingLive.set(key, -1);
    summary.bookmarksCreated += 1;
  }

  // 5. 确定性排序序号分配
  const existingBookmarkCategories = new Set<string>();
  const nextOrderByCategory = new Map<string, number>();
  for (const row of snapshot.bookmarkMaxOrders) {
    const key = categoryRefKey(
      row.categoryId !== null ? { kind: 'existing', id: row.categoryId } : null,
    );
    existingBookmarkCategories.add(key);
    nextOrderByCategory.set(key, Number(row.maxOrder ?? -1) + 1);
  }

  const allocateSortOrder = (ref: CategoryRef | null, explicit?: number): number => {
    const key = categoryRefKey(ref);
    const currentNext = nextOrderByCategory.get(key) ?? 0;
    if (!existingBookmarkCategories.has(key) && explicit !== undefined) {
      nextOrderByCategory.set(key, Math.max(currentNext, explicit + 1));
      return explicit;
    }
    nextOrderByCategory.set(key, currentNext + 1);
    return currentNext;
  };

  const bookmarkInserts: PlannedBookmarkInsert[] = rawInserts.map(({ bookmark, categoryRef }) => ({
    title: bookmark.title,
    url: bookmark.url,
    urlNormalized: normalizeUrl(bookmark.url),
    description: bookmark.description ?? null,
    iconUrl: bookmark.iconUrl ?? null,
    sortOrder: allocateSortOrder(categoryRef, bookmark.sortOrder),
    categoryRef,
    visibility: bookmark.visibility ?? 'private',
    archivedAt: bookmark.archivedAt ?? null,
    deletedAt: bookmark.deletedAt ?? null,
    addedAt: bookmark.addedAt ?? undefined,
    tags: bookmark.tags ?? [],
  }));

  return {
    promoteCommonToPrivateId,
    categoryWaves,
    bookmarkInserts,
    bookmarkUpdates,
    summary,
  };
}
