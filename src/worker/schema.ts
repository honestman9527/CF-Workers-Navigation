import { sql } from 'drizzle-orm';
import {
  AnySQLiteColumn,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

// parent_id 的两层约束由 0003_category_depth.sql 的触发器维护；system_key 的内置保护由 0006_common_category_and_scoped_url.sql 的触发器维护。
export const categories = sqliteTable(
  'categories',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    visibility: text('visibility', { enum: ['public', 'private'] })
      .notNull()
      .default('private'),
    parentId: integer('parent_id').references((): AnySQLiteColumn => categories.id, {
      onDelete: 'cascade',
    }),
    systemKey: text('system_key'),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    icon: text('icon'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: text('created_at')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text('updated_at')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    uniqueIndex('categories_slug_idx').on(table.slug),
    uniqueIndex('categories_system_key_idx')
      .on(table.systemKey)
      .where(sql`${table.systemKey} IS NOT NULL`),
    index('categories_parent_sort_idx').on(table.parentId, table.sortOrder),
    index('categories_visibility_parent_idx').on(table.visibility, table.parentId),
  ],
);

export const bookmarks = sqliteTable(
  'bookmarks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    visibility: text('visibility', { enum: ['public', 'private'] })
      .notNull()
      .default('private'),
    categoryId: integer('category_id').references(() => categories.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    url: text('url').notNull(),
    description: text('description'),
    iconUrl: text('icon_url'),
    /** @deprecated 仅保留以兼容滚动发布，业务不再读写。 */
    isPinned: integer('is_pinned', { mode: 'boolean' }).notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: text('archived_at'),
    deletedAt: text('deleted_at'),
    urlNormalized: text('url_normalized').notNull().default(''),
    createdAt: text('created_at')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
    updatedAt: text('updated_at')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [
    index('bookmarks_created_id_idx').on(table.createdAt, table.id),
    index('bookmarks_active_category_vis_sort_idx')
      .on(table.categoryId, table.visibility, table.sortOrder, table.id)
      .where(sql`${table.deletedAt} IS NULL AND ${table.archivedAt} IS NULL`),
    index('bookmarks_active_vis_created_idx')
      .on(table.visibility, table.createdAt, table.id)
      .where(sql`${table.deletedAt} IS NULL AND ${table.archivedAt} IS NULL`),
    index('bookmarks_category_status_created_idx').on(
      table.categoryId,
      table.deletedAt,
      table.archivedAt,
      table.createdAt,
      table.id,
    ),
    index('bookmarks_category_status_sort_idx').on(
      table.categoryId,
      table.deletedAt,
      table.archivedAt,
      table.sortOrder,
      table.id,
    ),
    index('bookmarks_status_created_idx').on(
      table.deletedAt,
      table.archivedAt,
      table.createdAt,
      table.id,
    ),
    uniqueIndex('bookmarks_category_url_normalized_idx')
      .on(table.categoryId, table.urlNormalized)
      .where(sql`${table.deletedAt} IS NULL AND ${table.categoryId} IS NOT NULL`),
    uniqueIndex('bookmarks_uncategorized_url_normalized_idx')
      .on(table.urlNormalized)
      .where(sql`${table.deletedAt} IS NULL AND ${table.categoryId} IS NULL`),
    index('bookmarks_url_normalized_active_idx')
      .on(table.urlNormalized)
      .where(sql`${table.deletedAt} IS NULL`),
    index('bookmarks_url_normalized_deleted_idx')
      .on(table.urlNormalized)
      .where(sql`${table.deletedAt} IS NOT NULL`),
  ],
);

export const tags = sqliteTable(
  'tags',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    createdAt: text('created_at')
      .notNull()
      .default(sql`CURRENT_TIMESTAMP`),
  },
  (table) => [uniqueIndex('tags_slug_idx').on(table.slug)],
);

export const bookmarkTags = sqliteTable(
  'bookmark_tags',
  {
    bookmarkId: integer('bookmark_id')
      .notNull()
      .references(() => bookmarks.id, { onDelete: 'cascade' }),
    tagId: integer('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'cascade' }),
  },
  (table) => [
    uniqueIndex('bookmark_tags_unique_idx').on(table.bookmarkId, table.tagId),
    index('bookmark_tags_tag_idx').on(table.tagId),
  ],
);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at')
    .notNull()
    .default(sql`CURRENT_TIMESTAMP`),
});

export const authSessions = sqliteTable(
  'auth_sessions',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull(),
    userAgent: text('user_agent'),
    createdAt: integer('created_at').notNull(),
    expiresAt: integer('expires_at').notNull(),
    persistent: integer('persistent', { mode: 'boolean' }).notNull().default(false),
  },
  (table) => [
    uniqueIndex('auth_sessions_token_hash_idx').on(table.tokenHash),
    index('auth_sessions_expires_at_idx').on(table.expiresAt),
  ],
);
