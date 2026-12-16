import type { ApiErrorShape } from '../errors';

import type {
  AdminStats,
  Bookmark,
  BookmarkInput,
  BookmarkListOptions,
  BookmarkPage,
  BootstrapOptions,
  BootstrapPayload,
  Category,
  CategoryInput,
  FaviconPreview,
  MetadataPreview,
  Settings,
  PublicSettings,
  Tag,
} from './types';

import { ENDPOINTS, buildQuery, joinUrl } from './endpoints';

export interface ClientOptions {
  baseUrl?: string;
  getToken?: () => string | undefined | null;
  fetch?: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
  cachePublicReads?: boolean;
  publicResponseCache?: PublicResponseCache;
}

export interface PublicResponseCache {
  read(key: string): Promise<unknown | undefined>;
  write(key: string, value: unknown): Promise<void>;
  clear(): Promise<void>;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const GET_FRESH_MS = 60_000;
const OFFLINE_CACHE_MAX_ENTRIES = 120;
const memoryGetCache = new Map<string, { until: number; value: unknown }>();
type PendingGet = { promise: Promise<unknown>; controller: AbortController; readers: number };
const pendingGetRequests = new Map<string, PendingGet>();
let apiCacheScope: 'public' | 'admin' = 'public';
let cacheEpoch = 0;
const responseCaches = new Set<PublicResponseCache>();
const clientIds = new WeakMap<ClientOptions, number>();
let nextClientId = 0;

export function setApiCacheScope(scope: 'public' | 'admin') {
  if (apiCacheScope === scope) return;
  apiCacheScope = scope;
  cacheEpoch += 1;
  memoryGetCache.clear();
  for (const pending of pendingGetRequests.values()) pending.controller.abort();
  pendingGetRequests.clear();
}

export function invalidateApiReadCaches() {
  cacheEpoch += 1;
  memoryGetCache.clear();
  for (const pending of pendingGetRequests.values()) pending.controller.abort();
  pendingGetRequests.clear();
  for (const cache of responseCaches) void cache.clear().catch(() => undefined);
}

async function awaitGet<T>(pending: PendingGet, signal?: AbortSignal | null): Promise<T> {
  pending.readers += 1;
  let onAbort: (() => void) | undefined;
  try {
    const aborted = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
      signal?.addEventListener('abort', onAbort, { once: true });
      if (signal?.aborted) onAbort();
    });
    return await Promise.race([pending.promise as Promise<T>, aborted]);
  } finally {
    if (onAbort) signal?.removeEventListener('abort', onAbort);
    pending.readers -= 1;
    if (pending.readers === 0) pending.controller.abort();
  }
}

function offlineEligible(path: string) {
  return /\/api\/v1\/(bootstrap|bookmarks(?:\/search)?|categories|tags|settings\/public)(?:\?|$)/.test(
    path,
  );
}

async function request<T>(options: ClientOptions, path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const epoch = cacheEpoch;
  const authToken = options.getToken?.();
  const cacheable =
    options.cachePublicReads === true &&
    !authToken &&
    method === 'GET' &&
    apiCacheScope === 'public' &&
    offlineEligible(path);
  const cacheKey = `${apiCacheScope}:${joinUrl(options.baseUrl ?? '', path)}`;
  const memoryKey = `${clientIds.get(options)}:${cacheKey}`;
  const callerSignal = init?.signal;
  init?.signal?.throwIfAborted();
  if (cacheable) {
    const cached = memoryGetCache.get(memoryKey);
    if (cached && cached.until > Date.now() && !path.startsWith(ENDPOINTS.bootstrap))
      return cached.value as T;
    const pending = pendingGetRequests.get(memoryKey);
    if (pending && !pending.controller.signal.aborted) return awaitGet<T>(pending, callerSignal);
  }
  const controller = new AbortController();
  if (cacheable) init = { ...init, signal: controller.signal };
  const headers = new Headers(init?.headers);
  if (authToken) headers.set('Authorization', `Bearer ${authToken}`);
  if (init?.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');

  const load = async () => {
    try {
      const response = await (options.fetch ?? globalThis.fetch)(
        joinUrl(options.baseUrl ?? '', path),
        {
          ...init,
          headers,
        },
      );
      const contentType = response.headers.get('Content-Type') ?? '';
      const body = contentType.includes('application/json')
        ? ((await response.json()) as T | ApiErrorShape)
        : null;
      if (!response.ok) {
        const shape = (body ?? {}) as ApiErrorShape;
        throw new ApiError(
          response.status,
          shape.error?.message ?? 'Request failed',
          shape.error?.code,
        );
      }
      init?.signal?.throwIfAborted();
      if (
        cacheable &&
        epoch === cacheEpoch &&
        response.headers.get('X-Nav-Authenticated') === 'false'
      ) {
        if (memoryGetCache.size >= OFFLINE_CACHE_MAX_ENTRIES) {
          const oldest = memoryGetCache.keys().next().value;
          if (oldest !== undefined) memoryGetCache.delete(oldest);
        }
        memoryGetCache.set(memoryKey, { until: Date.now() + GET_FRESH_MS, value: body });
        void options.publicResponseCache?.write(cacheKey, body).catch(() => undefined);
      }
      if (method !== 'GET') invalidateApiReadCaches();
      return body as T;
    } catch (error) {
      if (
        cacheable &&
        epoch === cacheEpoch &&
        !init?.signal?.aborted &&
        error instanceof TypeError
      ) {
        const saved = await options.publicResponseCache?.read(cacheKey).catch(() => undefined);
        if (saved !== undefined && epoch === cacheEpoch && !init?.signal?.aborted)
          return saved as T;
      }
      throw error;
    }
  };
  if (!cacheable) return load();
  const pending: PendingGet = {
    promise: load().finally(() => {
      if (pendingGetRequests.get(memoryKey) === pending) pendingGetRequests.delete(memoryKey);
    }),
    controller,
    readers: 0,
  };
  pendingGetRequests.set(memoryKey, pending);
  return awaitGet<T>(pending, callerSignal);
}

export interface ApiClient {
  login(password: string, options?: { rememberDays?: 7 | 30 }): Promise<void>;
  logout(): Promise<void>;
  me(signal?: AbortSignal): Promise<{ ok: true }>;
  getAuthSessions(signal?: AbortSignal): Promise<
    Array<{
      id: string;
      userAgent: string;
      createdAt: number;
      expiresAt: number;
      persistent: boolean;
      current: boolean;
    }>
  >;
  revokeAuthSession(id: string): Promise<void>;
  getBootstrap(options?: BootstrapOptions, signal?: AbortSignal): Promise<BootstrapPayload>;
  getBookmarks(options?: BookmarkListOptions, signal?: AbortSignal): Promise<BookmarkPage>;
  searchBookmarks(
    query: string,
    options?: BookmarkListOptions,
    signal?: AbortSignal,
  ): Promise<BookmarkPage>;
  getTags(signal?: AbortSignal): Promise<Tag[]>;
  getCategories(signal?: AbortSignal): Promise<Category[]>;
  createCategory(input: CategoryInput): Promise<Category>;
  updateCategory(id: number, input: Partial<CategoryInput>): Promise<Category>;
  deleteCategory(id: number): Promise<void>;
  reorderCategories(ids: number[]): Promise<void>;
  getMetadata(url: string, signal?: AbortSignal): Promise<MetadataPreview>;
  getFavicon(url: string, signal?: AbortSignal): Promise<FaviconPreview>;
  getPublicSettings(signal?: AbortSignal): Promise<PublicSettings>;
  getSettings(signal?: AbortSignal): Promise<Settings>;
  updateSettings(input: Partial<Settings>): Promise<Settings>;
  createBookmark(input: BookmarkInput): Promise<Bookmark>;
  updateBookmark(id: number, input: Partial<BookmarkInput>): Promise<Bookmark>;
  copyBookmark(id: number, categoryId: number | null): Promise<Bookmark>;
  reorderBookmarks(ids: number[]): Promise<void>;
  deleteBookmark(id: number): Promise<void>;
  archiveBookmark(id: number): Promise<Bookmark>;
  restoreBookmark(id: number): Promise<Bookmark>;
  permanentDeleteBookmark(id: number): Promise<void>;
  createTag(name: string): Promise<Tag>;
  updateTag(id: number, name: string): Promise<Tag>;
  deleteTag(id: number): Promise<void>;
  mergeTag(id: number, targetId: number): Promise<Tag>;
  getAdminStats(signal?: AbortSignal): Promise<AdminStats>;
}

export function createApiClient(options: ClientOptions): ApiClient {
  nextClientId += 1;
  clientIds.set(options, nextClientId);
  if (options.publicResponseCache) responseCaches.add(options.publicResponseCache);
  return {
    login(password, loginOptions) {
      return request<void>(options, ENDPOINTS.authLogin, {
        method: 'POST',
        body: JSON.stringify({ password, rememberDays: loginOptions?.rememberDays }),
      });
    },
    logout() {
      return request<void>(options, ENDPOINTS.authLogout, { method: 'POST' });
    },
    me(signal) {
      return request<{ ok: true }>(options, ENDPOINTS.authMe, { signal });
    },
    getAuthSessions(signal) {
      return request(options, ENDPOINTS.authSessions, { signal });
    },
    revokeAuthSession(id) {
      return request<void>(options, `${ENDPOINTS.authSessions}/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    },
    getBootstrap(bootstrapOptions, signal) {
      const path = `${ENDPOINTS.bootstrap}${buildQuery({
        ...bootstrapOptions,
      })}`;
      return request<BootstrapPayload>(options, path, { signal });
    },
    getBookmarks(listOptions, signal) {
      const path = `${ENDPOINTS.bookmarks}${buildQuery({
        ...listOptions,
      })}`;
      return request<BookmarkPage>(options, path, { signal });
    },
    searchBookmarks(query, listOptions, signal) {
      const path = `${ENDPOINTS.bookmarksSearch}${buildQuery({ q: query, ...listOptions })}`;
      return request<BookmarkPage>(options, path, { signal });
    },
    getTags(signal) {
      return request<Tag[]>(options, ENDPOINTS.tags, { signal });
    },
    getCategories(signal) {
      return request<Category[]>(options, ENDPOINTS.categories, { signal });
    },
    createCategory(input) {
      return request<Category>(options, ENDPOINTS.categories, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    updateCategory(id, input) {
      return request<Category>(options, `${ENDPOINTS.categories}/${id}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
    },
    deleteCategory(id) {
      return request<void>(options, `${ENDPOINTS.categories}/${id}`, { method: 'DELETE' });
    },
    reorderCategories(ids) {
      return request<void>(options, ENDPOINTS.categoriesReorder, {
        method: 'POST',
        body: JSON.stringify({ ids }),
      });
    },
    getMetadata(url, signal) {
      return request<MetadataPreview>(
        options,
        `${ENDPOINTS.bookmarksMetadata}${buildQuery({ url })}`,
        { signal },
      );
    },
    getFavicon(url, signal) {
      return request<FaviconPreview>(
        options,
        `${ENDPOINTS.bookmarksFavicon}${buildQuery({ url })}`,
        { signal },
      );
    },
    getPublicSettings(signal) {
      return request<PublicSettings>(options, ENDPOINTS.publicSettings, { signal });
    },
    getSettings(signal) {
      return request<Settings>(options, ENDPOINTS.settings, { signal });
    },
    updateSettings(input) {
      return request<Settings>(options, ENDPOINTS.settings, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
    },
    createBookmark(input) {
      return request<Bookmark>(options, ENDPOINTS.bookmarks, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },
    updateBookmark(id, input) {
      return request<Bookmark>(options, `${ENDPOINTS.bookmarks}/${id}`, {
        method: 'PUT',
        body: JSON.stringify(input),
      });
    },
    copyBookmark(id, categoryId) {
      return request<Bookmark>(options, ENDPOINTS.bookmarksCopy(id), {
        method: 'POST',
        body: JSON.stringify({ categoryId }),
      });
    },
    reorderBookmarks(ids) {
      return request<void>(options, ENDPOINTS.bookmarksReorder, {
        method: 'POST',
        body: JSON.stringify({ ids }),
      });
    },
    deleteBookmark(id) {
      return request<void>(options, `${ENDPOINTS.bookmarks}/${id}`, { method: 'DELETE' });
    },
    archiveBookmark(id) {
      return request<Bookmark>(options, `${ENDPOINTS.bookmarks}/${id}/archive`, { method: 'POST' });
    },
    restoreBookmark(id) {
      return request<Bookmark>(options, `${ENDPOINTS.bookmarks}/${id}/restore`, { method: 'POST' });
    },
    permanentDeleteBookmark(id) {
      return request<void>(options, `${ENDPOINTS.bookmarks}/${id}/permanent`, { method: 'DELETE' });
    },
    createTag(name) {
      return request<Tag>(options, ENDPOINTS.tags, {
        method: 'POST',
        body: JSON.stringify({ name }),
      });
    },
    updateTag(id, name) {
      return request<Tag>(options, `${ENDPOINTS.tags}/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ name }),
      });
    },
    deleteTag(id) {
      return request<void>(options, `${ENDPOINTS.tags}/${id}`, { method: 'DELETE' });
    },
    mergeTag(id, targetId) {
      return request<Tag>(options, ENDPOINTS.tagsMerge(id), {
        method: 'POST',
        body: JSON.stringify({ targetId }),
      });
    },
    getAdminStats(signal) {
      return request<AdminStats>(options, ENDPOINTS.adminStats, { signal });
    },
  };
}
