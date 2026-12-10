/** 跨端 API DTO：Worker 与 Web 的唯一契约。 */

import type { SearchEngine } from '../search';

/** 保留的「未分类」筛选值：任何分类 slug 不得与之相同。 */
export const UNCATEGORIZED_SLUG = 'uncategorized';

export type Visibility = 'public' | 'private';

export type CategorySystemKey = 'common';

export type Bookmark = {
  visibility: Visibility;
  effectiveVisibility: Visibility;
  id: number;
  title: string;
  url: string;
  description: string | null;
  iconUrl: string | null;
  /** 服务端签名的同源缓存图标代理地址（公网书签享边缘缓存，私有书签仅私有缓存，内网书签为 null）。 */
  iconProxyUrl?: string | null;
  sortOrder: number;
  categoryId: number | null;
  categorySlug: string | null;
  categoryName: string | null;
  tags: string[];
  archivedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type BookmarkInput = {
  visibility?: Visibility;
  title: string;
  url: string;
  description?: string | null;
  iconUrl?: string | null;
  categoryId?: number | null;
  tags?: string[];
};

export type BookmarkView = 'active' | 'archive' | 'trash' | 'all';

export type BookmarkListOptions = {
  view?: BookmarkView;
  category?: string;
  /** 分类仅匹配直属书签，默认仍包含后代。 */
  categoryOnly?: boolean;
  tag?: string;
  /** 仅返回没有任何标签的书签。 */
  untagged?: boolean;
  cursor?: string;
  limit?: number;
  /** 分页模式：提供 offset 时按「页码 + 总数」返回（total 字段），否则维持游标分页。 */
  offset?: number;
};

export type BookmarkPage = {
  items: Bookmark[];
  nextCursor: string | null;
  /** 仅分页模式（携带 offset）返回：符合当前筛选条件的记录总数。 */
  total?: number;
};

export type Tag = { id: number; name: string; slug: string; bookmarkCount: number };

export type Category = {
  visibility: Visibility;
  effectiveVisibility: Visibility;
  id: number;
  parentId: number | null;
  systemKey: CategorySystemKey | null;
  name: string;
  slug: string;
  icon: string | null;
  sortOrder: number;
  /** 该分类下直属活动书签数。 */
  bookmarkCount: number;
};

export type CategoryInput = {
  visibility?: Visibility;
  name: string;
  parentId?: number | null;
  icon?: string | null;
};

export type MetadataPreview = {
  url: string;
  title: string;
  description: string;
  iconUrl: string;
  iconProxyUrl?: string | null;
  keywords: string[];
  language: string;
  partial?: boolean;
  metadata: {
    page_url: string;
    canonical_url: string;
    keywords: string[];
    language: string;
    open_graph: Record<string, unknown>;
  };
};

export type FaviconPreview = {
  url: string;
  iconUrl: string;
  iconProxyUrl?: string | null;
  source: 'proxy' | 'none';
};

export type Settings = {
  defaultCategoryVisibility: Visibility;
  defaultBookmarkVisibility: Visibility;
  faviconProxyUrl: string;
  faviconProxyEnabled: boolean;
  /** 搜索引擎列表（导航首页网页模式使用）。 */
  searchEngines: SearchEngine[];
  /** 默认搜索引擎 id，须存在于 searchEngines。 */
  defaultEngineId: string;
  /** 导航首页背景图片（空串表示不启用）。 */
  backgroundImageUrl: string;
  /** 是否启用背景图片。 */
  backgroundImageEnabled: boolean;
};

/** 管理后台概览统计。 */
export type AdminStats = {
  bookmarks: {
    total: number;
    active: number;
    archived: number;
    trash: number;
  };
  categories: number;
  tags: number;
};

export type TransferFormat = 'html' | 'json';
export type ImportStrategy = 'skip' | 'create' | 'update';

export type ImportSummary = {
  categoriesFlattened: number;
  bookmarksCreated: number;
  bookmarksSkipped: number;
  bookmarksUpdated: number;
  errors: string[];
};

export type PublicSettings = Pick<
  Settings,
  'searchEngines' | 'defaultEngineId' | 'backgroundImageUrl' | 'backgroundImageEnabled'
>;

export type BootstrapOptions = {
  category?: string;
  q?: string;
  tag?: string;
  untagged?: boolean;
  mode?: 'site' | 'web';
};

export type BootstrapFeedEntry = {
  category?: string;
  categoryOnly?: boolean;
  tag?: string;
  untagged?: boolean;
  query?: string;
  page: BookmarkPage;
};

export type BootstrapPayload = {
  authed: boolean;
  settings: PublicSettings;
  categories: Category[];
  tags: Tag[];
  initialFeeds: BootstrapFeedEntry[];
  visibilityDefaults?: Pick<Settings, 'defaultCategoryVisibility' | 'defaultBookmarkVisibility'>;
};
