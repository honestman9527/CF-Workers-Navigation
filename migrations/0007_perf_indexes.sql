DROP INDEX IF EXISTS `bookmarks_category_idx`;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `bookmarks_created_id_idx` ON `bookmarks` (`created_at`, `id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `bookmarks_active_category_vis_sort_idx` ON `bookmarks` (`category_id`, `visibility`, `sort_order`, `id`) WHERE `deleted_at` IS NULL AND `archived_at` IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `bookmarks_active_vis_created_idx` ON `bookmarks` (`visibility`, `created_at`, `id`) WHERE `deleted_at` IS NULL AND `archived_at` IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `categories_visibility_parent_idx` ON `categories` (`visibility`, `parent_id`);
