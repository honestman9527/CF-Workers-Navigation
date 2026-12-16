import type { Bookmark, BookmarkPage, Category, Tag } from '../../src/shared/api/types';

import { env, exports } from 'cloudflare:workers';
import { expect } from 'vitest';

export const API = 'https://example.com/api/v1';

export const adminHeaders = {
  Authorization: 'Bearer dev-password',
  'Content-Type': 'application/json',
};

export const authOnlyHeaders = {
  Authorization: 'Bearer dev-password',
};

export async function resetDatabase(db: D1Database = env.DB) {
  await db.batch([
    db.prepare('DELETE FROM auth_sessions'),
    db.prepare('DELETE FROM bookmark_tags'),
    db.prepare('DELETE FROM bookmarks'),
    db.prepare('DELETE FROM tags'),
    db.prepare('DELETE FROM settings'),
    db.prepare('DELETE FROM categories WHERE system_key IS NULL'),
    db.prepare(
      `UPDATE categories
       SET name = '常用',
           slug = 'common',
           icon = 'Star',
           parent_id = NULL,
           sort_order = 0,
           visibility = 'public'
       WHERE system_key = 'common'`,
    ),
  ]);
}

export function apiFetch(path: string, init?: RequestInit) {
  const url = path.startsWith('http://') || path.startsWith('https://') ? path : `${API}${path}`;
  return exports.default.fetch(url, init);
}

export async function apiJson<T>(
  path: string,
  init?: RequestInit,
  expectedStatus = 200,
): Promise<T> {
  const res = await apiFetch(path, init);
  if (res.status !== expectedStatus) {
    const body = await res.text();
    expect(res.status, `Unexpected status for ${path}: ${body}`).toBe(expectedStatus);
  }
  return res.json<T>();
}

export async function createCategory(
  input: {
    name: string;
    icon?: string | null;
    parentId?: number | null;
    visibility?: 'public' | 'private';
  },
  headers: HeadersInit = adminHeaders,
) {
  return apiJson<Category>(
    '/categories',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    },
    201,
  );
}

export async function createBookmark(
  input: {
    title: string;
    url: string;
    description?: string | null;
    iconUrl?: string | null;
    categoryId?: number | null;
    visibility?: 'public' | 'private';
    tags?: string[];
  },
  headers: HeadersInit = adminHeaders,
) {
  return apiJson<Bookmark>(
    '/bookmarks',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(input),
    },
    201,
  );
}

export async function createTag(name: string, headers: HeadersInit = adminHeaders) {
  return apiJson<Tag>(
    '/tags',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ name }),
    },
    201,
  );
}

export async function listCategories(headers: HeadersInit = adminHeaders): Promise<Category[]> {
  return apiJson<Category[]>('/categories', { headers });
}

export async function listTags(headers: HeadersInit = adminHeaders): Promise<Tag[]> {
  return apiJson<Tag[]>('/tags', { headers });
}

export async function listBookmarks(
  query = '',
  headers: HeadersInit = adminHeaders,
): Promise<{ response: Response; page: BookmarkPage }> {
  const response = await apiFetch(`/bookmarks${query}`, { headers });
  return { response, page: await response.json<BookmarkPage>() };
}

export async function searchBookmarks(
  query: string,
  options: Record<string, string> = {},
  headers: HeadersInit = adminHeaders,
): Promise<{ response: Response; page: BookmarkPage | null }> {
  const endpoint = new URL(`${API}/bookmarks/search`);
  endpoint.searchParams.set('q', query);
  for (const [key, value] of Object.entries(options)) endpoint.searchParams.set(key, value);
  const response = await exports.default.fetch(endpoint, { headers });
  return { response, page: response.ok ? await response.json<BookmarkPage>() : null };
}
