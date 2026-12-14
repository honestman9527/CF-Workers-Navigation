import type { SQL, SQLWrapper } from 'drizzle-orm';

import { sql } from 'drizzle-orm';

export {
  computeBookmarkEffectiveVisibility,
  computeCategoryEffectiveVisibility,
  resolveCategoryDeleteSolidification,
  resolveCategoryEffectiveVisibilities,
  resolveCategoryHierarchy,
  solidifyOptionalVisibility,
  solidifyVisibility,
  type CategoryVisibilityNode,
  type ResolvedCategoryHierarchy,
} from './visibility-rules';

const SQL_IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function assertSqlIdentifier(identifier: string): string {
  if (!SQL_IDENTIFIER_RE.test(identifier)) {
    throw new Error(`Invalid SQL identifier: ${identifier}`);
  }
  return identifier;
}

function col(alias: string, column: string): SQL {
  return sql.raw(`${assertSqlIdentifier(alias)}.${assertSqlIdentifier(column)}`);
}

/** Two-level category depth is enforced by 0003 triggers, avoiding recursive CTE scans. */
export const privateCategoryIds = sql`(
  SELECT id FROM categories WHERE visibility = 'private'
  UNION
  SELECT c.id FROM categories c
  INNER JOIN categories p ON c.parent_id = p.id
  WHERE p.visibility = 'private'
)`;

/** 自包含公开活动书签过滤条件：由调用方显式指定书签表别名。 */
export function publicBookmarkCondition(bookmarkAlias: string): SQL {
  const visibility = col(bookmarkAlias, 'visibility');
  const categoryId = col(bookmarkAlias, 'category_id');
  const archivedAt = col(bookmarkAlias, 'archived_at');
  const deletedAt = col(bookmarkAlias, 'deleted_at');
  return sql`${visibility} = 'public'
  AND (${categoryId} IS NULL OR ${categoryId} NOT IN ${privateCategoryIds})
  AND ${archivedAt} IS NULL AND ${deletedAt} IS NULL`;
}

/** 基于私有分类集合子查询计算书签有效权限：显式绑定书签表别名。 */
export function bookmarkEffectiveVisibility(bookmarkAlias: string): SQL {
  const visibility = col(bookmarkAlias, 'visibility');
  const categoryId = col(bookmarkAlias, 'category_id');
  return sql`CASE
  WHEN ${visibility} = 'private' OR ${categoryId} IN ${privateCategoryIds}
  THEN 'private' ELSE 'public' END`;
}

/** 基于私有分类集合子查询计算分类有效权限：显式绑定分类表别名。 */
export function categoryEffectiveVisibility(categoryAlias: string): SQL {
  const id = col(categoryAlias, 'id');
  return sql`CASE
  WHEN ${id} IN ${privateCategoryIds} THEN 'private' ELSE 'public' END`;
}

export type JoinedCategoryAliases = {
  category: string;
  parent: string;
};

export type JoinedBookmarkAliases = JoinedCategoryAliases & {
  bookmark: string;
};

/** 供已 LEFT JOIN 父分类的查询复用的分类有效权限片段，显式声明分类与父分类别名。 */
export function joinedCategoryEffectiveVisibility(aliases: JoinedCategoryAliases): SQL {
  const categoryVisibility = col(aliases.category, 'visibility');
  const parentVisibility = col(aliases.parent, 'visibility');
  return sql`CASE
  WHEN ${categoryVisibility} = 'private' OR ${parentVisibility} = 'private'
  THEN 'private' ELSE 'public' END`;
}

/** 供已 LEFT JOIN 分类与父分类的查询复用的书签有效权限片段，显式声明三表别名。 */
export function joinedBookmarkEffectiveVisibility(aliases: JoinedBookmarkAliases): SQL {
  const bookmarkVisibility = col(aliases.bookmark, 'visibility');
  const categoryVisibility = col(aliases.category, 'visibility');
  const parentVisibility = col(aliases.parent, 'visibility');
  return sql`CASE
  WHEN ${bookmarkVisibility} = 'private' OR ${categoryVisibility} = 'private' OR ${parentVisibility} = 'private'
  THEN 'private' ELSE 'public' END`;
}

/** 供已 LEFT JOIN 父分类的查询复用的公开分类条件，显式声明分类与父分类别名。 */
export function joinedPublicCategoryCondition(aliases: JoinedCategoryAliases): SQL {
  const categoryVisibility = col(aliases.category, 'visibility');
  const parentId = col(aliases.parent, 'id');
  const parentVisibility = col(aliases.parent, 'visibility');
  return sql`${categoryVisibility} = 'public' AND (${parentId} IS NULL OR ${parentVisibility} = 'public')`;
}

/** 供已 LEFT JOIN 分类与父分类的查询复用的自包含公开书签条件，显式声明三表别名。 */
export function joinedPublicBookmarkCondition(aliases: JoinedBookmarkAliases): SQL {
  const bookmarkVisibility = col(aliases.bookmark, 'visibility');
  const categoryId = col(aliases.category, 'id');
  return sql`${bookmarkVisibility} = 'public' AND (${categoryId} IS NULL OR (${joinedPublicCategoryCondition(aliases)}))`;
}

/** 删除私有分类上移子分类时的显式私有固化 SQL 表达式（显式绑定列引用）。 */
export function solidifyCategoryVisibilitySql(
  categoryIdColumn: SQLWrapper,
  visibilityColumn: SQLWrapper,
): SQL {
  return sql`CASE WHEN ${categoryIdColumn} IN ${privateCategoryIds} THEN 'private' ELSE ${visibilityColumn} END`;
}

/** 删除私有分类迁移/软删书签时的显式私有固化 SQL 表达式（显式绑定列引用）。 */
export function solidifyBookmarkVisibilitySql(
  categoryIdColumn: SQLWrapper,
  visibilityColumn: SQLWrapper,
): SQL {
  return sql`CASE WHEN ${categoryIdColumn} IN ${privateCategoryIds} THEN 'private' ELSE ${visibilityColumn} END`;
}
