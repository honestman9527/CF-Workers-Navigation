import type { AdminStats } from '../../src/shared/api/types';

import { env, exports } from 'cloudflare:workers';
import { drizzle } from 'drizzle-orm/d1';
import { beforeEach, describe, expect, it } from 'vitest';

import { getAdminStats } from '../../src/worker/services/admin';
import {
  adminHeaders,
  apiFetch,
  apiJson,
  createBookmark,
  createCategory,
  createTag,
  resetDatabase,
} from './_helpers';

describe('health and global security headers', () => {
  it('returns ok with defensive headers on /health', async () => {
    const response = await exports.default.fetch('https://example.com/health');

    expect(response.status).toBe(200);
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(await response.json()).toEqual({ ok: true });
  });

  it('keeps API authentication errors uncacheable and protected from framing', async () => {
    const response = await apiFetch('/admin/stats');
    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
  });
});

describe('admin api', () => {
  beforeEach(() => resetDatabase());

  it('reports accurate overview counts across bookmark states', async () => {
    const category = await createCategory({ name: '统计分类' });
    await createTag('统计标签');

    await createBookmark({
      title: 'Active',
      url: 'https://stats-active.example.com',
      categoryId: category.id,
    });
    await createBookmark({ title: 'Plain', url: 'https://stats-plain.example.com' });
    const archived = await createBookmark({
      title: 'Archived',
      url: 'https://stats-archived.example.com',
    });
    const trash = await createBookmark({ title: 'Trash', url: 'https://stats-trash.example.com' });

    await apiFetch(`/bookmarks/${archived.id}/archive`, {
      method: 'POST',
      headers: adminHeaders,
    });
    await apiFetch(`/bookmarks/${trash.id}`, {
      method: 'DELETE',
      headers: adminHeaders,
    });

    const stats = await apiJson<AdminStats>('/admin/stats', { headers: adminHeaders });

    expect(stats.bookmarks.total).toBe(4);
    expect(stats.bookmarks.active).toBe(2);
    expect(stats.bookmarks.archived).toBe(1);
    expect(stats.bookmarks.trash).toBe(1);
    expect(stats.categories).toBe(2);
    expect(stats.tags).toBe(1);
  });

  it('fetches admin stats in a single SQL query', async () => {
    const queries: string[] = [];
    const db = drizzle(env.DB, {
      logger: {
        logQuery(query) {
          queries.push(query);
        },
      },
    });
    const stats = await getAdminStats(db);
    expect(stats.bookmarks.total).toBe(0);
    expect(queries).toHaveLength(1);
  });
});
