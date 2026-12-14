// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api, ApiError } from '@/api/client';
import { useBookmarkReorder } from '@/features/bookmarks/useBookmarkReorder';

import { mount } from '../../render';

vi.mock('@/api/client', () => {
  class MockApiError extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string, message: string) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }
  return {
    api: {
      reorderBookmarks: vi.fn(),
    },
    ApiError: MockApiError,
  };
});

type Item = { id: number };

let app: Awaited<ReturnType<typeof mount>>;

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(async () => {
  await app?.cleanup();
});

it('乐观应用重排并持久化成功，并发保存期间忽略二次触发，失败精确回滚并提示错误', async () => {
  const onSuccess = vi.fn();
  const onError = vi.fn();
  const onUnauthorized = vi.fn();
  let latestItems: Item[] = [];
  let apiHandle!: ReturnType<typeof useBookmarkReorder>;

  function Host() {
    const [items, setItems] = useState<Item[]>([{ id: 1 }, { id: 2 }, { id: 3 }]);
    latestItems = items;
    const reorder = useBookmarkReorder({
      items,
      scopeKey: 'cat-a',
      applyOrder: (ids) => setItems(ids.map((id) => ({ id }))),
      onSuccess,
      onError,
      onUnauthorized,
      fallbackErrorMessage: '排序失败',
    });
    apiHandle = reorder;
    return <div data-saving={String(reorder.saving)}>{items.map((item) => item.id).join(',')}</div>;
  }

  let resolveFirst!: () => void;
  vi.mocked(api.reorderBookmarks).mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        resolveFirst = resolve;
      }),
  );

  app = await mount(<Host />);

  // 触发首次保存：立即乐观更新并进入 saving，期间二次请求被拦截
  let firstPromise!: Promise<boolean>;
  let secondResult = true;
  await act(async () => {
    firstPromise = apiHandle.reorder([2, 1, 3]);
    secondResult = await apiHandle.reorder([3, 2, 1]);
  });
  expect(secondResult).toBe(false);
  expect(latestItems.map((i) => i.id)).toEqual([2, 1, 3]);
  expect(api.reorderBookmarks).toHaveBeenCalledTimes(1);
  expect(apiHandle.saving).toBe(true);

  await act(async () => {
    resolveFirst();
    expect(await firstPromise).toBe(true);
  });
  expect(apiHandle.saving).toBe(false);
  expect(onSuccess).toHaveBeenCalledTimes(1);

  // 失败时精确回滚到本次操作前顺序 [2, 1, 3] 并报告错误
  vi.mocked(api.reorderBookmarks).mockRejectedValueOnce(new Error('后端保存失败'));
  await act(async () => {
    expect(await apiHandle.reorder([3, 2, 1])).toBe(false);
  });
  expect(latestItems.map((i) => i.id)).toEqual([2, 1, 3]);
  expect(onError).toHaveBeenCalledWith('后端保存失败');
  expect(onUnauthorized).not.toHaveBeenCalled();
});

it('跨作用域切换后安全忽略过期响应与过期回滚，401 统一透传未授权回调', async () => {
  const onSuccess = vi.fn();
  const onError = vi.fn();
  const onUnauthorized = vi.fn();
  let setScope!: (nextScope: string, nextItems: Item[]) => void;
  let latestItems: Item[] = [];
  let apiHandle!: ReturnType<typeof useBookmarkReorder>;

  function Host() {
    const [state, setState] = useState({
      scopeKey: 'cat-a',
      items: [{ id: 1 }, { id: 2 }],
    });
    latestItems = state.items;
    setScope = (scopeKey, items) => setState({ scopeKey, items });
    const reorder = useBookmarkReorder({
      items: state.items,
      scopeKey: state.scopeKey,
      applyOrder: (ids) =>
        setState((prev) => ({
          ...prev,
          items: ids.map((id) => ({ id })),
        })),
      onSuccess,
      onError,
      onUnauthorized,
    });
    apiHandle = reorder;
    return <div data-scope={state.scopeKey}>{state.items.map((i) => i.id).join(',')}</div>;
  }

  let rejectOld!: (error: Error) => void;
  vi.mocked(api.reorderBookmarks).mockImplementationOnce(
    () =>
      new Promise<void>((_, reject) => {
        rejectOld = reject;
      }),
  );

  app = await mount(<Host />);

  // 在 cat-a 发起重排，但请求未返回前切换到 cat-b
  let oldPromise!: Promise<boolean>;
  await act(async () => {
    oldPromise = apiHandle.reorder([2, 1]);
  });
  expect(apiHandle.saving).toBe(true);

  await act(() => {
    setScope('cat-b', [{ id: 10 }, { id: 20 }]);
  });
  // 新作用域立即可交互，不被旧请求锁死
  expect(apiHandle.saving).toBe(false);

  // 旧请求迟到失败：不得回滚 cat-b，也不触发 onError
  await act(async () => {
    rejectOld(new Error('旧分类网络失败'));
    expect(await oldPromise).toBe(false);
  });
  expect(latestItems.map((i) => i.id)).toEqual([10, 20]);
  expect(onError).not.toHaveBeenCalled();

  // 新作用域遇 401：触发 onUnauthorized 且不触发普通 onError
  vi.mocked(api.reorderBookmarks).mockRejectedValueOnce(
    new ApiError(401, 'unauthorized', '登录过期'),
  );
  await act(async () => {
    expect(await apiHandle.reorder([20, 10])).toBe(false);
  });
  expect(onUnauthorized).toHaveBeenCalledTimes(1);
  expect(onError).not.toHaveBeenCalled();
});
