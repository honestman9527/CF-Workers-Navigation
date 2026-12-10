-- 补回活跃书签单列规范化 URL 索引，修复导入查重（不限定 category_id 时）退化为活跃全表扫描。
CREATE INDEX IF NOT EXISTS `bookmarks_url_normalized_active_idx`
  ON `bookmarks` (`url_normalized`)
  WHERE `deleted_at` IS NULL;
