import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { api, ApiError } from '@/api/client';

export type BookmarkReorderOptions = {
  /** 当前列表条目序列，用于捕获每次提交前的精确回滚基线。 */
  items: ReadonlyArray<{ id: number }>;
  /** 当前列表作用域签名（如前台 feed.key、后台 view|category|categoryOnly|page|pageSize）。 */
  scopeKey: string;
  /** 同步应用乐观顺序或失败回滚到外部列表状态。 */
  applyOrder: (ids: number[]) => void;
  /** 排序持久化成功回调（仅在仍挂载且作用域未切换时触发）。 */
  onSuccess?: () => void;
  /** 排序持久化失败回调（非 401 且作用域未切换时触发）。 */
  onError?: (message: string) => void;
  /** 会话过期（401）回调，统一触发未授权退出流程。 */
  onUnauthorized?: () => void;
  /** 非 Error 异常时的默认错误提示文案。 */
  fallbackErrorMessage?: string;
};

function isUnauthorizedError(error: unknown): boolean {
  return (
    (error instanceof ApiError && error.status === 401) ||
    (typeof error === 'object' &&
      error !== null &&
      'status' in error &&
      (error as { status?: unknown }).status === 401)
  );
}

/**
 * 前后台共享的书签乐观重排协调 Hook（零 UI 外观依赖）：
 * - 立即应用乐观顺序并向服务端持久化；
 * - 记录单次提交前的精确基线，网络失败时自动回滚并回调错误；
 * - 通过作用域签名与请求代数拦截切分类/搜索/翻页后的过期响应与过期回滚；
 * - 并发保存保护防止同一作用域下乱序覆盖；遇到 401 统一透传未授权回调。
 */
export function useBookmarkReorder(options: BookmarkReorderOptions) {
  const [saving, setSaving] = useState(false);

  const optionsRef = useRef(options);
  const aliveRef = useRef(true);
  const savingRef = useRef(false);
  const activeTokenRef = useRef(0);
  const lastScopeKeyRef = useRef(options.scopeKey);

  useLayoutEffect(() => {
    optionsRef.current = options;
  });

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      activeTokenRef.current += 1;
      savingRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (lastScopeKeyRef.current === options.scopeKey) return;
    lastScopeKeyRef.current = options.scopeKey;
    // 切换作用域后，使旧作用域在途保存失效，新作用域立即可交互。
    activeTokenRef.current += 1;
    savingRef.current = false;
    setSaving(false);
  }, [options.scopeKey]);

  const reorder = useCallback(async (nextIds: number[]): Promise<boolean> => {
    if (savingRef.current) return false;
    const current = optionsRef.current;
    const rollbackIds = current.items.map((item) => item.id);
    const requestScope = current.scopeKey;
    const token = ++activeTokenRef.current;

    savingRef.current = true;
    setSaving(true);
    current.applyOrder(nextIds);

    try {
      await api.reorderBookmarks(nextIds);
      if (
        !aliveRef.current ||
        activeTokenRef.current !== token ||
        optionsRef.current.scopeKey !== requestScope
      ) {
        return false;
      }
      optionsRef.current.onSuccess?.();
      return true;
    } catch (error: unknown) {
      if (isUnauthorizedError(error)) {
        optionsRef.current.onUnauthorized?.();
        return false;
      }
      if (
        !aliveRef.current ||
        activeTokenRef.current !== token ||
        optionsRef.current.scopeKey !== requestScope
      ) {
        return false;
      }
      optionsRef.current.applyOrder(rollbackIds);
      const fallback = optionsRef.current.fallbackErrorMessage ?? '排序保存失败';
      optionsRef.current.onError?.(error instanceof Error ? error.message : fallback);
      return false;
    } finally {
      if (aliveRef.current && activeTokenRef.current === token) {
        savingRef.current = false;
        setSaving(false);
      }
    }
  }, []);

  return {
    saving,
    reorder,
  };
}
