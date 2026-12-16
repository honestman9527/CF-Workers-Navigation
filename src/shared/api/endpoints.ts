export const API_V1_PREFIX = '/api/v1';

export const ENDPOINTS = {
  authLogin: `${API_V1_PREFIX}/auth/login`,
  authLogout: `${API_V1_PREFIX}/auth/logout`,
  authMe: `${API_V1_PREFIX}/auth/me`,
  authSessions: `${API_V1_PREFIX}/auth/sessions`,
  bootstrap: `${API_V1_PREFIX}/bootstrap`,
  bookmarks: `${API_V1_PREFIX}/bookmarks`,
  bookmarksReorder: `${API_V1_PREFIX}/bookmarks/reorder`,
  bookmarksCopy: (id: number) => `${API_V1_PREFIX}/bookmarks/${id}/copy`,
  bookmarksSearch: `${API_V1_PREFIX}/bookmarks/search`,
  bookmarksMetadata: `${API_V1_PREFIX}/bookmarks/metadata`,
  bookmarksFavicon: `${API_V1_PREFIX}/bookmarks/favicon`,
  iconProxy: `${API_V1_PREFIX}/icons/proxy`,
  categories: `${API_V1_PREFIX}/categories`,
  categoriesReorder: `${API_V1_PREFIX}/categories/reorder`,
  publicSettings: `${API_V1_PREFIX}/settings/public`,
  settings: `${API_V1_PREFIX}/settings`,
  tags: `${API_V1_PREFIX}/tags`,
  tagsMerge: (id: number) => `${API_V1_PREFIX}/tags/${id}/merge`,
  adminStats: `${API_V1_PREFIX}/admin/stats`,
  transferExport: `${API_V1_PREFIX}/transfer/export`,
  transferExportPrepare: `${API_V1_PREFIX}/transfer/export/prepare`,
  transferImport: `${API_V1_PREFIX}/transfer/import`,
} as const;

export function buildQuery(
  params: Record<string, string | number | boolean | undefined | null>,
): string {
  const usp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null) usp.set(key, String(value));
  }
  const query = usp.toString();
  return query ? `?${query}` : '';
}

export function joinUrl(base: string, path: string): string {
  const normalizedBase = base.replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return normalizedBase ? `${normalizedBase}${normalizedPath}` : normalizedPath;
}
