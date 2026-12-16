import type { Bookmark } from '@shared/api/types';

import { act, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

import { api, ApiError } from '@/api/client';
import { usePagedBookmarks } from '@/features/bookmarks/usePagedBookmarks';

import { mount } from '../../render';

vi.mock('@/api/client', async () => {
  const { ApiError: RealApiError } = await import('@shared/api/client');
  return {
    api: { getBookmarks: vi.fn(), searchBookmarks: vi.fn() },
    ApiError: RealApiError,
  };
});

type PagedProps = Parameters<typeof usePagedBookmarks>[0];

function makeBookmark(id: number, title: string, sortOrder: number): Bookmark {
  return {
    id,
    title,
    url: `https://site-${id}.example.com`,
    description: null,
    iconUrl: null,
    iconProxyUrl: null,
    sortOrder,
    visibility: 'public',
    effectiveVisibility: 'public',
    categoryId: 1,
    categoryName: '工具',
    categorySlug: 'tools',
    tags: [],
    archivedAt: null,
    deletedAt: null,
    createdAt: '2026-01-01 00:00:00',
    updatedAt: '2026-01-01 00:00:00',
  };
}

function baseProps(overrides: Partial<PagedProps> = {}): PagedProps {
  return {
    view: 'active',
    query: '',
    pageSize: 24,
    page: 1,
    onPageChange: vi.fn(),
    onError: vi.fn(),
    onUnauthorized: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

it('请求无标签分页与总数，支持搜索分页', async () => {
  vi.mocked(api.getBookmarks).mockResolvedValue({ items: [], total: 72, nextCursor: null });
  vi.mocked(api.searchBookmarks).mockResolvedValue({ items: [], total: 0, nextCursor: null });

  let result!: ReturnType<typeof usePagedBookmarks>;
  let updateProps!: (next: PagedProps) => void;
  function Host() {
    const [props, setProps] = useState<PagedProps>(() => baseProps({ untagged: true, page: 2 }));
    updateProps = setProps;
    result = usePagedBookmarks(props);
    return null;
  }

  await mount(<Host />);
  expect(api.getBookmarks).toHaveBeenCalledWith(
    expect.objectContaining({ view: 'active', untagged: true, offset: 24, limit: 24 }),
    expect.any(AbortSignal),
  );
  expect(result.total).toBe(72);

  await act(async () => {
    updateProps(baseProps({ page: 1, query: 'hello', untagged: undefined }));
  });
  expect(api.searchBookmarks).toHaveBeenCalledWith(
    'hello',
    expect.objectContaining({ offset: 0, limit: 24 }),
    expect.any(AbortSignal),
  );
});

it('末页越界收敛，空库回第一页', async () => {
  const onPageChange = vi.fn();
  vi.mocked(api.getBookmarks).mockResolvedValue({ items: [], total: 25, nextCursor: null });
  let result!: ReturnType<typeof usePagedBookmarks>;

  function Host() {
    result = usePagedBookmarks(baseProps({ page: 3, onPageChange }));
    return null;
  }

  await mount(<Host />);
  expect(onPageChange).toHaveBeenCalledWith(2);

  vi.mocked(api.getBookmarks).mockResolvedValue({ items: [], total: 0, nextCursor: null });
  await act(() => result.refresh());
  expect(onPageChange).toHaveBeenCalledWith(1);
});

it('筛选条件变化时单次请求回到第 1 页，不触发双请求', async () => {
  vi.mocked(api.getBookmarks).mockResolvedValue({
    items: [makeBookmark(1, 'A', 0)],
    total: 40,
    nextCursor: null,
  });
  let setTagFilter!: (tag?: string) => void;
  let goPage2!: () => void;

  function Host() {
    const [tag, setTag] = useState<string | undefined>(undefined);
    const paged = usePagedBookmarks({
      view: 'active',
      tag,
      query: '',
      pageSize: 20,
      onUnauthorized: vi.fn(),
      onError: vi.fn(),
    });
    setTagFilter = setTag;
    goPage2 = () => paged.setPage(2);
    return <span>{paged.page}</span>;
  }

  await mount(<Host />);
  expect(api.getBookmarks).toHaveBeenCalledTimes(1);

  await act(async () => goPage2());
  expect(api.getBookmarks).toHaveBeenCalledTimes(2);
  expect(api.getBookmarks).toHaveBeenLastCalledWith(
    expect.objectContaining({ offset: 20 }),
    expect.any(AbortSignal),
  );

  vi.mocked(api.getBookmarks).mockClear();
  await act(async () => setTagFilter('react'));
  expect(api.getBookmarks).toHaveBeenCalledTimes(1);
  expect(api.getBookmarks).toHaveBeenCalledWith(
    expect.objectContaining({ tag: 'react', offset: 0 }),
    expect.any(AbortSignal),
  );
});

it('取消的旧响应不会覆盖新页', async () => {
  let resolve!: (value: Awaited<ReturnType<typeof api.getBookmarks>>) => void;
  vi.mocked(api.getBookmarks).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );

  let result!: ReturnType<typeof usePagedBookmarks>;
  let setTag!: (tag?: string) => void;
  function Host() {
    const [tag, updateTag] = useState<string | undefined>(undefined);
    setTag = updateTag;
    result = usePagedBookmarks(baseProps({ tag }));
    return null;
  }

  await mount(<Host />);
  const signal = vi.mocked(api.getBookmarks).mock.calls[0][1];
  vi.mocked(api.getBookmarks).mockResolvedValue({ items: [], total: 2, nextCursor: null });
  await act(async () => setTag('new'));
  expect(signal?.aborted).toBe(true);
  await act(async () => resolve({ items: [], total: 999, nextCursor: null }));
  expect(result.total).toBe(2);
});

it('请求失败提供错误状态，401 触发未授权回调，重试成功清除错误', async () => {
  const onUnauthorized = vi.fn();
  const onError = vi.fn();
  vi.mocked(api.getBookmarks).mockRejectedValueOnce(new Error('网络中断'));

  let result!: ReturnType<typeof usePagedBookmarks>;
  function Host() {
    result = usePagedBookmarks(baseProps({ onUnauthorized, onError }));
    return null;
  }

  await mount(<Host />);
  expect(result.error).toBe('网络中断');
  expect(result.loading).toBe(false);

  vi.mocked(api.getBookmarks).mockRejectedValueOnce(
    new ApiError(401, '会话已过期', 'unauthorized'),
  );
  await act(() => result.refresh());
  expect(onUnauthorized).toHaveBeenCalledTimes(1);

  vi.mocked(api.getBookmarks).mockResolvedValue({ items: [], total: 0, nextCursor: null });
  await act(() => result.refresh());
  expect(result.error).toBeNull();
});

it('支持 categoryOnly 过滤与本地 setOrder 重排', async () => {
  vi.mocked(api.getBookmarks).mockResolvedValue({
    items: [makeBookmark(1, 'A', 0), makeBookmark(2, 'B', 1)],
    total: 2,
    nextCursor: null,
  });

  let result!: ReturnType<typeof usePagedBookmarks>;
  function Host() {
    result = usePagedBookmarks(baseProps({ category: 'tools', categoryOnly: true, page: 1 }));
    return null;
  }

  await mount(<Host />);
  expect(api.getBookmarks).toHaveBeenLastCalledWith(
    expect.objectContaining({ category: 'tools', categoryOnly: true }),
    expect.any(AbortSignal),
  );
  await act(() => {
    result.setOrder([2, 1]);
  });
  expect(result.items.map((item) => item.id)).toEqual([2, 1]);
  expect(result.items.map((item) => item.sortOrder)).toEqual([0, 1]);
});
