import type { Bookmark, BookmarkListOptions } from '@shared/api/types';

import { useCallback, useEffect, useRef, useState } from 'react';

import { api, ApiError } from '@nav/api/client';

import {
  createBookmarkFeedCache,
  type BookmarkFeedCache,
  type FeedState,
} from './bookmarkFeedCache';

const FULL_PAGE_LIMIT = 100;
const MAX_AUTO_PAGES = 100;

const empty = {
  items: [],
  nextCursor: null,
  loading: false,
  loadingMore: false,
  loaded: false,
  error: null,
};

/** 当前范围的自动全量游标资源；最近访问范围可恢复，取消的响应不能写入缓存。 */
export function useBookmarkFeed({
  category,
  categoryOnly,
  tag,
  untagged,
  query = '',
  enabled = true,
  cacheVisited = false,
  version = 0,
  onUnauthorized,
  coordinator,
}: {
  category?: string;
  categoryOnly?: boolean;
  tag?: string;
  untagged?: boolean;
  query?: string;
  enabled?: boolean;
  cacheVisited?: boolean;
  version?: number;
  onUnauthorized: () => void;
  coordinator?: BookmarkFeedCache;
}) {
  const key = JSON.stringify([category, tag, untagged, query, version, categoryOnly]);
  const [ownCoordinator] = useState(createBookmarkFeedCache);
  const changes = coordinator ?? ownCoordinator;
  const cache = changes.snapshots;
  // 分组重新挂载时同步呈现缓存，使布局阶段恢复滚动时已有完整页面高度。
  const [state, setState] = useState<FeedState>(
    () => (cacheVisited && cache.get(key)) || { ...empty, key },
  );
  const stateRef = useRef(state);
  const [retry, setRetry] = useState(0);
  const controller = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const unauthorized = useRef(onUnauthorized);
  useEffect(() => {
    unauthorized.current = onUnauthorized;
  }, [onUnauthorized]);

  const publish = useCallback(
    (next: FeedState) => {
      stateRef.current = next;
      if (cacheVisited && (next.loaded || next.error)) {
        cache.delete(next.key);
        cache.set(next.key, { ...next, loading: false, loadingMore: false });
        while (cache.size > 24) cache.delete(cache.keys().next().value!);
      }
      setState(next);
    },
    [cacheVisited, cache],
  );

  useEffect(
    () =>
      changes.subscribe((bookmark) => {
        const patch = (value: FeedState): FeedState => ({
          ...value,
          items: value.items.map((item) => (item.id === bookmark.id ? bookmark : item)),
        });
        publish(patch(stateRef.current));
      }),
    [changes, publish],
  );

  const request = useCallback(
    (signal: AbortSignal, cursor?: string) => {
      const options: BookmarkListOptions = {
        view: 'active',
        category,
        categoryOnly,
        tag,
        untagged,
        limit: FULL_PAGE_LIMIT,
        cursor,
      };
      return query
        ? api.searchBookmarks(query, options, signal)
        : api.getBookmarks(options, signal);
    },
    [category, categoryOnly, tag, untagged, query],
  );

  const drain = useCallback(
    async (current: AbortController, seed: FeedState) => {
      if (!enabled || current.signal.aborted || busy.current) return;
      busy.current = true;
      const isResume = Boolean(seed.loaded && seed.nextCursor);
      if (isResume) {
        publish({ ...seed, loading: false, loadingMore: true, error: null });
      } else {
        publish({ ...empty, key: seed.key, loading: true });
      }

      const seenCursors = new Set<string>();
      let cursor: string | undefined = isResume ? (seed.nextCursor ?? undefined) : undefined;
      let loaded = isResume;

      try {
        for (let pageCount = 0; pageCount < MAX_AUTO_PAGES; pageCount += 1) {
          if (current.signal.aborted) return;
          if (cursor !== undefined) {
            if (seenCursors.has(cursor)) break;
            seenCursors.add(cursor);
          }

          const read = changes.beginRead(current.signal);
          let page: Awaited<ReturnType<typeof request>>;
          let reconciled: Bookmark[];
          try {
            page = await request(current.signal, cursor);
            if (current.signal.aborted) return;
            reconciled = read.reconcile(page.items);
          } finally {
            read.finish();
          }

          const latest = stateRef.current;
          const existingIds = new Set(latest.items.map((item) => item.id));
          const merged =
            pageCount === 0 && !isResume
              ? reconciled
              : [...latest.items, ...reconciled.filter((item) => !existingIds.has(item.id))];
          loaded = true;

          const nextCursor =
            page.nextCursor && !seenCursors.has(page.nextCursor) ? page.nextCursor : null;
          const hasMore = Boolean(nextCursor && pageCount + 1 < MAX_AUTO_PAGES);
          publish({
            ...empty,
            key: seed.key,
            items: merged,
            nextCursor: hasMore ? nextCursor : null,
            loading: false,
            loadingMore: hasMore,
            loaded: true,
            error: null,
          });
          if (!hasMore || !nextCursor) break;
          cursor = nextCursor;
        }
      } catch (error: unknown) {
        if (current.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          unauthorized.current();
          return;
        }
        const message = error instanceof Error ? error.message : '加载失败';
        if (loaded) {
          publish({
            ...stateRef.current,
            key: seed.key,
            nextCursor: cursor ?? null,
            loaded: true,
            loading: false,
            loadingMore: false,
            error: message,
          });
        } else {
          publish({ ...empty, key: seed.key, error: message });
        }
      } finally {
        if (controller.current === current) busy.current = false;
      }
    },
    [enabled, publish, changes, request],
  );

  useEffect(() => {
    changes.invalidate(version);
  }, [changes, version]);

  useEffect(() => {
    if (!enabled) return;
    const current = new AbortController();
    controller.current = current;
    busy.current = false;
    const saved = cacheVisited ? cache.get(key) : undefined;
    if (saved) {
      if (saved.loaded && saved.nextCursor && !saved.error) {
        void drain(current, saved);
      } else {
        publish(saved);
      }
      return () => current.abort();
    }
    void drain(current, { ...empty, key });
    return () => current.abort();
  }, [key, enabled, retry, version, cacheVisited, publish, cache, drain]);

  const setOrder = useCallback(
    (nextIds: number[]): Bookmark[] => {
      const current = stateRef.current;
      const byId = new Map(current.items.map((item) => [item.id, item]));
      const seen = new Set<number>();
      const reordered: Bookmark[] = [];
      for (const id of nextIds) {
        const item = byId.get(id);
        if (item && !seen.has(id)) {
          seen.add(id);
          reordered.push(item);
        }
      }
      for (const item of current.items) {
        if (!seen.has(item.id)) reordered.push(item);
      }
      const slots = current.items.map((item) => item.sortOrder).sort((a, b) => a - b);
      const nextItems = reordered.map((item, index) => ({
        ...item,
        sortOrder: slots[index] ?? index,
      }));
      publish({ ...current, items: nextItems });
      return nextItems;
    },
    [publish],
  );

  return {
    ...(state.key === key
      ? state
      : (cacheVisited && cache.get(key)) || { ...empty, key, loading: enabled }),
    setOrder,
    retry: () => {
      const currentState = stateRef.current;
      const current = controller.current;
      if (
        enabled &&
        currentState.loaded &&
        currentState.nextCursor &&
        currentState.key === key &&
        current &&
        !current.signal.aborted
      ) {
        void drain(current, currentState);
      } else {
        cache.delete(key);
        setRetry((value) => value + 1);
      }
    },
  };
}

export type BookmarkFeed = ReturnType<typeof useBookmarkFeed>;
