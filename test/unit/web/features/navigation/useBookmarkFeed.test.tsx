import type { Bookmark, BookmarkPage } from '@shared/api/types';

import { act, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

import { api, ApiError } from '@/api/client';
import {
  createBookmarkFeedCache,
  type BookmarkFeedCache,
} from '@/features/navigation/bookmarkFeedCache';
import { useBookmarkFeed } from '@/features/navigation/useBookmarkFeed';

import { buttonWithText, click, mount } from '../../render';

vi.mock('@/api/client', async () => {
  const { ApiError: RealApiError } = await import('@shared/api/client');
  return {
    api: { getBookmarks: vi.fn(), searchBookmarks: vi.fn() },
    ApiError: RealApiError,
  };
});

const bookmark = (id: number) => ({ id, title: `网站${id}` }) as Bookmark;

beforeEach(() => vi.resetAllMocks());

function Probe({
  coordinator,
  onUnauthorized = vi.fn(),
}: {
  coordinator?: BookmarkFeedCache;
  onUnauthorized?: () => void;
}) {
  const [category, setCategory] = useState('one');
  const [version, setVersion] = useState(0);
  const feed = useBookmarkFeed({
    category,
    cacheVisited: true,
    version,
    coordinator,
    onUnauthorized,
  });
  return (
    <>
      <button type="button" onClick={feed.loadMore}>
        加载更多
      </button>
      <button type="button" onClick={feed.retry}>
        重试
      </button>
      <button type="button" onClick={() => setCategory('two')}>
        切换
      </button>
      <button type="button" onClick={() => setCategory('one')}>
        返回
      </button>
      <button type="button" onClick={() => setVersion((value) => value + 1)}>
        刷新
      </button>
      <output>
        {feed.items.map((item) => item.title).join(',')}
        {feed.error}
      </output>
    </>
  );
}

it('单批上限100条，按需继续加载并去重，续拉失败保留内容并支持重试相同游标', async () => {
  vi.mocked(api.getBookmarks)
    .mockResolvedValueOnce({ items: [bookmark(1)], nextCursor: 'next' })
    .mockRejectedValueOnce(new Error('断网'))
    .mockResolvedValueOnce({ items: [bookmark(1), bookmark(2)], nextCursor: null });
  const { container } = await mount(<Probe />);
  expect(api.getBookmarks).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({ category: 'one', limit: 100 }),
    expect.any(AbortSignal),
  );
  expect(api.getBookmarks).toHaveBeenCalledTimes(1);
  await click(buttonWithText(container, '加载更多'));
  expect(api.getBookmarks).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ category: 'one', cursor: 'next', limit: 100 }),
    expect.any(AbortSignal),
  );
  expect(container.textContent).toContain('网站1断网');
  await click(buttonWithText(container, '重试'));
  expect(api.getBookmarks).toHaveBeenNthCalledWith(
    3,
    expect.objectContaining({ cursor: 'next', limit: 100 }),
    expect.any(AbortSignal),
  );
  expect(container.querySelector('output')!.textContent).toBe('网站1,网站2');
});

it('401 未授权错误通知调用方回调', async () => {
  const onUnauthorized = vi.fn();
  vi.mocked(api.getBookmarks).mockRejectedValueOnce(new ApiError(401, '会话过期', 'unauthorized'));
  await mount(<Probe onUnauthorized={onUnauthorized} />);
  expect(onUnauthorized).toHaveBeenCalledOnce();
});

it('切换筛选立即清空旧数据，取消请求并忽略迟到响应', async () => {
  let finish!: (value: BookmarkPage) => void;
  vi.mocked(api.getBookmarks)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({ items: [bookmark(2)], nextCursor: null });
  const { container } = await mount(<Probe />);
  const signal = vi.mocked(api.getBookmarks).mock.calls[0][1]!;
  await click(buttonWithText(container, '切换'));
  expect(signal.aborted).toBe(true);
  await act(async () => finish({ items: [bookmark(1)], nextCursor: 'old' }));
  expect(container.querySelector('output')!.textContent).toBe('网站2');
});

it('返回失败缓存保留已加载项与错误不自动重发，重试继续原游标；版本更新使旧缓存失效', async () => {
  vi.mocked(api.getBookmarks)
    .mockResolvedValueOnce({ items: [bookmark(1)], nextCursor: 'page2' })
    .mockResolvedValueOnce({ items: [bookmark(2)], nextCursor: 'page3' })
    .mockRejectedValueOnce(new Error('续拉失败'))
    .mockResolvedValueOnce({ items: [bookmark(20)], nextCursor: null })
    .mockResolvedValueOnce({ items: [bookmark(3)], nextCursor: null })
    .mockResolvedValueOnce({ items: [bookmark(10)], nextCursor: null })
    .mockResolvedValueOnce({ items: [bookmark(30)], nextCursor: null });
  const { container } = await mount(<Probe />);
  await click(buttonWithText(container, '加载更多'));
  await click(buttonWithText(container, '加载更多'));
  expect(container.querySelector('output')?.textContent).toBe('网站1,网站2续拉失败');
  await click(buttonWithText(container, '切换'));
  const count = vi.mocked(api.getBookmarks).mock.calls.length;
  await click(buttonWithText(container, '返回'));
  expect(api.getBookmarks).toHaveBeenCalledTimes(count);
  expect(container.querySelector('output')?.textContent).toBe('网站1,网站2续拉失败');
  await click(buttonWithText(container, '重试'));
  expect(api.getBookmarks).toHaveBeenLastCalledWith(
    expect.objectContaining({ cursor: 'page3', limit: 100 }),
    expect.any(AbortSignal),
  );
  expect(container.querySelector('output')?.textContent).toBe('网站1,网站2,网站3');
  await click(buttonWithText(container, '刷新'));
  expect(container.querySelector('output')?.textContent).toBe('网站10');
  await click(buttonWithText(container, '切换'));
  expect(container.querySelector('output')?.textContent).toBe('网站30');
});

it('取消未完成的续拉后返回原分类保留内容，主动继续加载，迟到响应不污染缓存', async () => {
  let finish!: (value: BookmarkPage) => void;
  vi.mocked(api.getBookmarks)
    .mockResolvedValueOnce({ items: [bookmark(1)], nextCursor: 'next' })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({ items: [bookmark(20)], nextCursor: null })
    .mockResolvedValueOnce({ items: [bookmark(2)], nextCursor: null });
  const { container } = await mount(<Probe />);
  await click(buttonWithText(container, '加载更多'));
  const signal = vi.mocked(api.getBookmarks).mock.calls[1][1]!;
  await click(buttonWithText(container, '切换'));
  expect(signal.aborted).toBe(true);
  await act(() => finish({ items: [bookmark(99)], nextCursor: 'bad' }));
  await click(buttonWithText(container, '返回'));
  expect(container.querySelector('output')?.textContent).toBe('网站1');
  await click(buttonWithText(container, '加载更多'));
  expect(api.getBookmarks).toHaveBeenLastCalledWith(
    expect.objectContaining({ cursor: 'next', limit: 100 }),
    expect.any(AbortSignal),
  );
  expect(container.querySelector('output')?.textContent).toBe('网站1,网站2');
});

it('缓存首次加载错误后仍可原地重试', async () => {
  vi.mocked(api.getBookmarks)
    .mockRejectedValueOnce(new Error('首次失败'))
    .mockResolvedValueOnce({ items: [bookmark(1)], nextCursor: null });
  const { container } = await mount(<Probe />);
  expect(container.textContent).toContain('首次失败');
  await click(buttonWithText(container, '重试'));
  expect(container.querySelector('output')?.textContent).toBe('网站1');
});

it('组合范围缓存保留近期访问，超过容量后重新读取最早范围', async () => {
  let choose!: (category: string) => void;
  vi.mocked(api.getBookmarks).mockResolvedValue({ items: [bookmark(1)], nextCursor: null });
  function Host() {
    const [category, setCategory] = useState('first');
    choose = setCategory;
    const feed = useBookmarkFeed({ category, cacheVisited: true, onUnauthorized: vi.fn() });
    return <output>{feed.items.length}</output>;
  }
  await mount(<Host />);
  for (let index = 0; index < 25; index += 1) await act(() => choose(`category-${index}`));
  const requests = vi.mocked(api.getBookmarks).mock.calls.length;
  await act(() => choose('category-23'));
  expect(api.getBookmarks).toHaveBeenCalledTimes(requests);
  await act(() => choose('first'));
  expect(api.getBookmarks).toHaveBeenCalledTimes(requests + 1);
});

it('提交期间的旧读取采用已提交变更，之后的新读取接管数据', async () => {
  const coordinator = createBookmarkFeedCache();
  let finish!: (value: BookmarkPage) => void;
  vi.mocked(api.getBookmarks)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce({ items: [{ ...bookmark(1), title: '服务端新值' }], nextCursor: null });
  const { container } = await mount(<Probe coordinator={coordinator} />);
  await act(() => coordinator.apply({ ...bookmark(1), title: '本次已提交' }));
  await act(() => finish({ items: [bookmark(1)], nextCursor: null }));
  expect(container.querySelector('output')?.textContent).toBe('本次已提交');
  await click(buttonWithText(container, '刷新'));
  expect(container.querySelector('output')?.textContent).toBe('服务端新值');
});

it('变更同步到已访问分类，续拉中的迟到数据不撤销变更', async () => {
  const coordinator = createBookmarkFeedCache();
  let finishFirstPage!: (value: BookmarkPage) => void;
  let finishSecondPage!: (value: BookmarkPage) => void;
  vi.mocked(api.getBookmarks)
    .mockResolvedValueOnce({ items: [bookmark(1)], nextCursor: 'next' })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishFirstPage = resolve;
        }),
    )
    .mockResolvedValueOnce({ items: [bookmark(20)], nextCursor: null })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSecondPage = resolve;
        }),
    );
  const { container } = await mount(<Probe coordinator={coordinator} />);
  await click(buttonWithText(container, '加载更多'));
  await click(buttonWithText(container, '切换'));
  await act(() => finishFirstPage({ items: [bookmark(99)], nextCursor: null }));
  await act(() => coordinator.apply({ ...bookmark(1), title: '已缓存变更' }));
  await click(buttonWithText(container, '返回'));
  expect(container.querySelector('output')?.textContent).toBe('已缓存变更');
  await click(buttonWithText(container, '加载更多'));
  await act(() => {
    coordinator.apply({ ...bookmark(1), title: '最新首条' });
    coordinator.apply({ ...bookmark(2), title: '最新追加条目' });
    finishSecondPage({ items: [bookmark(2)], nextCursor: null });
  });
  expect(container.querySelector('output')?.textContent).toBe('最新首条,最新追加条目');
});

it('服务端返回重复游标时停止继续加载', async () => {
  vi.mocked(api.getBookmarks)
    .mockResolvedValueOnce({ items: [bookmark(1)], nextCursor: 'loop' })
    .mockResolvedValueOnce({ items: [bookmark(2)], nextCursor: 'loop' });
  const { container } = await mount(<Probe />);
  await click(buttonWithText(container, '加载更多'));
  expect(api.getBookmarks).toHaveBeenCalledTimes(2);
  expect(container.querySelector('output')?.textContent).toBe('网站1,网站2');
});
