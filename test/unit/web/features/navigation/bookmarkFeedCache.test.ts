import type { Bookmark, BootstrapFeedEntry } from '@shared/api/types';

import { describe, expect, it, vi } from 'vitest';

import { createBookmarkFeedCache } from '@/features/navigation/bookmarkFeedCache';

function bookmark(id: number, title = `网站 ${id}`): Bookmark {
  return {
    id,
    title,
    url: `https://example.com/${id}`,
    description: null,
    iconUrl: null,
    iconProxyUrl: null,
    categoryId: 1,
    categoryName: '常用',
    categorySlug: 'common',
    tags: [],
    sortOrder: id,
    visibility: 'public',
    effectiveVisibility: 'public',
    archivedAt: null,
    deletedAt: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

describe('bookmarkFeedCache 公开契约', () => {
  it('以归一化结构化范围匹配预取条目并通知订阅者', () => {
    const cache = createBookmarkFeedCache();
    const listener = vi.fn();
    cache.subscribeSnapshots(listener);

    const entries: BootstrapFeedEntry[] = [
      {
        category: 'common',
        categoryOnly: true,
        page: { items: [bookmark(1), bookmark(2)], nextCursor: 'cursor-2' },
      },
      {
        category: undefined,
        tag: 'docs',
        untagged: true,
        query: '  Workers ',
        page: { items: [bookmark(3)], nextCursor: null },
      },
    ];

    cache.hydrateEntries(entries);
    expect(listener).toHaveBeenCalledTimes(1);

    const groupHit = cache.getSnapshot({
      category: 'common',
      categoryOnly: true,
      query: '',
      untagged: false,
      version: 0,
    });
    expect(groupHit?.items.map((item) => item.id)).toEqual([1, 2]);
    expect(groupHit?.nextCursor).toBe('cursor-2');
    expect(groupHit?.loaded).toBe(true);

    // tag 存在时 untagged 被忽略，前后空格不影响命中
    const searchHit = cache.getSnapshot({
      tag: 'docs',
      query: 'Workers',
      version: 0,
    });
    expect(searchHit?.items.map((item) => item.id)).toEqual([3]);
  });

  it('hydrateEntries 与 setSnapshot 共享统一容量淘汰上界', () => {
    const cache = createBookmarkFeedCache(3);
    const entries: BootstrapFeedEntry[] = [1, 2, 3, 4].map((index) => ({
      category: `cat-${index}`,
      categoryOnly: true,
      page: { items: [bookmark(index)], nextCursor: null },
    }));

    cache.hydrateEntries(entries);
    expect(cache.getSnapshot({ category: 'cat-1', categoryOnly: true })).toBeUndefined();
    expect(cache.getSnapshot({ category: 'cat-2', categoryOnly: true })).toBeDefined();
    expect(cache.getSnapshot({ category: 'cat-4', categoryOnly: true })).toBeDefined();
  });

  it('beginRead().reconcile 合并在途读取期间发生的提交变更，invalidate 与 deleteSnapshot 正确清理缓存', () => {
    const cache = createBookmarkFeedCache();
    const scope = { category: 'common', categoryOnly: true, version: 0 };
    cache.hydrateEntries([
      {
        category: 'common',
        categoryOnly: true,
        page: { items: [bookmark(1, '旧标题')], nextCursor: null },
      },
    ]);

    const read = cache.beginRead();
    cache.apply(bookmark(1, '已提交标题'));
    expect(read.reconcile([bookmark(1, '迟到旧标题')])).toEqual([bookmark(1, '已提交标题')]);

    cache.deleteSnapshot(scope);
    expect(cache.getSnapshot(scope)).toBeUndefined();

    cache.hydrateEntries([
      { category: 'common', categoryOnly: true, page: { items: [bookmark(2)], nextCursor: null } },
    ]);
    cache.invalidate(1);
    expect(cache.getSnapshot(scope)).toBeUndefined();
  });

  it('collectRecentBookmarks 按优先结果与近期分组去重汇总，并响应 apply 实时更新', () => {
    const cache = createBookmarkFeedCache();
    cache.hydrateEntries([
      {
        category: 'common',
        categoryOnly: true,
        page: { items: [bookmark(1, '旧标题'), bookmark(2)], nextCursor: null },
      },
      {
        category: 'dev',
        categoryOnly: true,
        page: { items: [bookmark(2), bookmark(3)], nextCursor: null },
      },
    ]);

    cache.apply(bookmark(1, '已更新标题'));
    const collected = cache.collectRecentBookmarks([bookmark(10, '搜索结果优先')]);
    expect(collected.map((item) => [item.id, item.title])).toEqual([
      [10, '搜索结果优先'],
      [1, '已更新标题'],
      [2, '网站 2'],
      [3, '网站 3'],
    ]);
  });
});
