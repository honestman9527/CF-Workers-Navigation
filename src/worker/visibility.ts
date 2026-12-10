import { sql } from 'drizzle-orm';

/** Two-level category depth is enforced by 0003 triggers, avoiding recursive CTE scans. */
export const privateCategoryIds = sql`(
  SELECT id FROM categories WHERE visibility = 'private'
  UNION
  SELECT c.id FROM categories c
  INNER JOIN categories p ON c.parent_id = p.id
  WHERE p.visibility = 'private'
)`;

/** All callers use the same b alias, including counts and FTS queries. */
export const publicBookmarkCondition = sql`b.visibility = 'public'
  AND (b.category_id IS NULL OR b.category_id NOT IN ${privateCategoryIds})
  AND b.archived_at IS NULL AND b.deleted_at IS NULL`;

export const bookmarkEffectiveVisibility = sql`CASE
  WHEN b.visibility = 'private' OR b.category_id IN ${privateCategoryIds}
  THEN 'private' ELSE 'public' END`;
export const categoryEffectiveVisibility = sql`CASE
  WHEN c.id IN ${privateCategoryIds} THEN 'private' ELSE 'public' END`;

/** 供已 LEFT JOIN 父分类的查询复用的有效权限片段（alias: c / cp / b）。 */
export const joinedCategoryEffectiveVisibility = sql`CASE
  WHEN c.visibility = 'private' OR cp.visibility = 'private'
  THEN 'private' ELSE 'public' END`;

export const joinedBookmarkEffectiveVisibility = sql`CASE
  WHEN b.visibility = 'private' OR c.visibility = 'private' OR cp.visibility = 'private'
  THEN 'private' ELSE 'public' END`;

export const joinedPublicCategoryCondition = sql`c.visibility = 'public' AND (cp.id IS NULL OR cp.visibility = 'public')`;

export const joinedPublicBookmarkCondition = sql`b.visibility = 'public' AND (c.id IS NULL OR (${joinedPublicCategoryCondition}))`;
