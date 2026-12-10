import type { Bookmark, BookmarkView } from '@shared/api/types';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { api, ApiError } from '@/api/client';
import { reorderItemsByIds } from '@/lib/sortable';

/** 后台网站列表可选每页条数。 */
export const PAGE_SIZES = [10, 20, 50, 100] as const;

/**
 * 前后台共用的页码分页：offset + total（服务端），筛选变化同步回第 1 页（零重复请求），
 * 越界（如删除末页最后一条）时自动收敛到最后一页。
 */
export function usePagedBookmarks({
  view,
  category,
  categoryOnly,
  tag,
  untagged,
  query,
  pageSize,
  page: controlledPage,
  onPageChange,
  onUnauthorized,
  onError,
}: {
  view: BookmarkView;
  category?: string;
  categoryOnly?: boolean;
  tag?: string;
  untagged?: boolean;
  page?: number;
  onPageChange?: (page: number) => void;
  query: string;
  pageSize: number;
  onUnauthorized: () => void;
  onError: (message: string) => void;
}) {
  const filterKey = JSON.stringify([view, category, categoryOnly, tag, untagged, query, pageSize]);
  const [items, setItems] = useState<Bookmark[]>([]);
  const itemsRef = useRef<Bookmark[]>([]);
  const [total, setTotal] = useState(0);
  const [localPagination, setLocalPagination] = useState({ filterKey, page: 1 });
  const localPage = localPagination.filterKey === filterKey ? localPagination.page : 1;
  const page = controlledPage ?? localPage;
  const callbacks = useRef({ onUnauthorized, onError, onPageChange });
  useLayoutEffect(() => {
    callbacks.current = { onUnauthorized, onError, onPageChange };
  }, [onUnauthorized, onError, onPageChange]);
  const setPage = useCallback(
    (value: number) => {
      if (callbacks.current.onPageChange) callbacks.current.onPageChange(value);
      else setLocalPagination({ filterKey, page: value });
    },
    [filterKey],
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const offset = (page - 1) * pageSize;
    const request = query
      ? api.searchBookmarks(
          query,
          {
            view,
            category,
            categoryOnly: categoryOnly || undefined,
            tag,
            untagged,
            offset,
            limit: pageSize,
          },
          controller.signal,
        )
      : api.getBookmarks(
          {
            view,
            category,
            categoryOnly: categoryOnly || undefined,
            tag,
            untagged,
            offset,
            limit: pageSize,
          },
          controller.signal,
        );
    void request
      .then((result) => {
        if (controller.signal.aborted) return;
        itemsRef.current = result.items;
        setItems(result.items);
        setTotal(result.total ?? result.items.length);
        // 越界收敛：本页为空且不在第 1 页时，跳到（可能缩小的）最后一页。
        if (result.items.length === 0 && page > 1) {
          setPage(Math.max(1, Math.ceil((result.total ?? 0) / pageSize)));
        }
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted) return;
        if (caught instanceof DOMException && caught.name === 'AbortError') return;
        if (caught instanceof ApiError && caught.status === 401) callbacks.current.onUnauthorized();
        else {
          const message = caught instanceof Error ? caught.message : '加载失败';
          setError(message);
          callbacks.current.onError(message);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [page, pageSize, view, category, categoryOnly, tag, untagged, query, refreshKey, setPage]);

  const setOrder = useCallback((nextIds: number[]): Bookmark[] => {
    const nextItems = reorderItemsByIds(itemsRef.current, nextIds);
    itemsRef.current = nextItems;
    setItems(nextItems);
    return nextItems;
  }, []);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return {
    items,
    error,
    total,
    page,
    totalPages,
    loading,
    setPage,
    setOrder,
    refresh: () => setRefreshKey((value) => value + 1),
  };
}
