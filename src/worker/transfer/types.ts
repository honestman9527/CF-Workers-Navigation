import type { CategorySystemKey, Visibility } from '../../shared/api/types';
export type TransferBookmark = {
  visibility?: Visibility;
  title: string;
  url: string;
  description?: string | null;
  iconUrl?: string | null;
  /** 仅保留用于兼容旧版 JSON 备份导入时自动迁移至内置「常用」分类。 */
  isPinned?: boolean;
  sortOrder?: number;
  categorySlug?: string | null;
  /** HTML 导入不包含标签概念，使用 undefined 表示更新时保留原标签；JSON 传数组（含空数组表示清空）。 */
  tags?: string[];
  archivedAt?: string | null;
  deletedAt?: string | null;
  addedAt?: string | null;
};

export type TransferCategory = {
  visibility?: Visibility;
  systemKey?: CategorySystemKey | null;
  name: string;
  slug?: string;
  icon?: string | null;
  parentSlug?: string | null;
};

export type TransferData = {
  version: 1 | 2;
  /** 导入源格式（HTML 不含标签/归档/完整图标元数据，strategy=update 时需保留已有字段）。 */
  sourceFormat?: ExportFormat;
  exportedAt: string;
  bookmarks: TransferBookmark[];
  categories?: TransferCategory[];
};

export type { ImportStrategy, ImportSummary } from '../../shared/api/types';

export type ExportFormat = 'html' | 'json';
