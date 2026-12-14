// @vitest-environment jsdom
import type { Bookmark } from '@shared/api/types';

import { createStore, Provider } from 'jotai';
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { usePagedBookmarks } from '@/features/bookmarks/usePagedBookmarks';
import { BrandIcon } from '@/features/layout/BrandIcon';
import { createBookmarkFeedCache } from '@/features/navigation/bookmarkFeedCache';
import { FeedContent } from '@/features/navigation/BookmarkSection';
import { CommandPalette } from '@/features/navigation/CommandPalette';
import { AppearanceDomSync, useAppearanceDraft } from '@/hooks/useAppearance';

import { mount } from '../../render';

vi.mock('@/api/client', () => ({
  api: {
    searchBookmarks: vi.fn(),
    getBookmarks: vi.fn(),
    reorderBookmarks: vi.fn(),
  },
  ApiError: class extends Error {
    constructor(
      public status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));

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

let app: Awaited<ReturnType<typeof mount>> | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  document.documentElement.classList.remove('dark', 'light');
});

afterEach(async () => {
  if (app) {
    await app.cleanup();
    app = undefined;
  }
});

describe('Phase 3 前端核心修复回归测试', () => {
  it('CommandPalette 补齐 combobox ARIA 并在远程检索失败时展示错误提示', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(api.searchBookmarks).mockRejectedValueOnce(new Error('后端超时'));
      app = await mount(
        <CommandPalette
          open
          onOpenChange={vi.fn()}
          roots={[]}
          totals={new Map()}
          recentBookmarks={[makeBookmark(1, 'Cloudflare', 0)]}
          theme="light"
          resolvedTheme="light"
          setTheme={vi.fn()}
          palette="indigo"
          setPalette={vi.fn()}
          density="comfortable"
          setDensity={vi.fn()}
          authed={false}
          onSelectCategory={vi.fn()}
          onOpenBookmark={vi.fn()}
          onCreateBookmark={vi.fn()}
          onAdmin={vi.fn()}
          onLogin={vi.fn()}
          onUnauthorized={vi.fn()}
        />,
      );
      const combobox = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
      expect(combobox).not.toBeNull();
      expect(combobox.getAttribute('aria-expanded')).toBe('true');
      const listboxId = combobox.getAttribute('aria-controls');
      expect(listboxId).toBeTruthy();
      expect(document.getElementById(listboxId!)?.getAttribute('role')).toBe('listbox');

      const activeId = combobox.getAttribute('aria-activedescendant');
      expect(activeId).toBeTruthy();
      const activeOpt = document.getElementById(activeId!);
      expect(activeOpt?.getAttribute('role')).toBe('option');
      expect(activeOpt?.getAttribute('tabindex')).toBe('-1');

      await act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
          combobox,
          'zzzz-not-found',
        );
        combobox.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      expect(document.querySelector('[role="alert"]')?.textContent).toContain('后端超时');
    } finally {
      vi.useRealTimers();
    }
  });

  it('useTheme 消费者（BrandIcon）重新挂载不会冲掉设置页实时主题预览', async () => {
    const store = createStore();
    let setShowIcon!: (show: boolean) => void;
    let previewDark!: () => void;

    function DraftHost() {
      const { updateDraft } = useAppearanceDraft();
      const [showIcon, setShow] = useState(false);
      setShowIcon = setShow;
      previewDark = () => updateDraft({ theme: 'dark' });
      return (
        <>
          <AppearanceDomSync showWallpaper={false} />
          {showIcon ? <BrandIcon /> : null}
        </>
      );
    }

    app = await mount(
      <Provider store={store}>
        <DraftHost />
      </Provider>,
    );
    await act(() => previewDark());
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    await act(() => setShowIcon(true));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(app.container.querySelector('img')?.getAttribute('src')).toBe('/hm-dark.svg?v=1');
  });

  it('ConfirmDialog 在 busy=true 时拦截关闭操作', async () => {
    const onOpenChange = vi.fn();
    app = await mount(
      <ConfirmDialog open busy title="删除分类" onOpenChange={onOpenChange} onConfirm={vi.fn()} />,
    );
    await act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it('usePagedBookmarks 筛选条件变化时单次请求回到第 1 页，不触发双请求', async () => {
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

    app = await mount(<Host />);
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

  it('键盘排序多步预览后保存失败，精确回滚到抓取前初始顺序', async () => {
    vi.mocked(api.reorderBookmarks).mockRejectedValueOnce(new Error('保存失败'));
    const initial = [
      makeBookmark(1, '第一项', 0),
      makeBookmark(2, '第二项', 1),
      makeBookmark(3, '第三项', 2),
    ];
    let currentItems = initial;

    function Host() {
      const [items, setItems] = useState(initial);
      currentItems = items;
      const cache = createBookmarkFeedCache();
      return (
        <FeedContent
          reorderable
          sortMode
          feed={{
            key: 'k',
            items,
            nextCursor: null,
            loading: false,
            loadingMore: false,
            loaded: true,
            error: null,
            retry: vi.fn(),
            setOrder(nextIds) {
              const map = new Map(items.map((item) => [item.id, item]));
              const next = nextIds.map((id) => map.get(id)!);
              setItems(next);
              return next;
            },
          }}
          actions={{
            authed: true,
            pendingIds: new Set(),
            categories: [],
            cache,
            onEdit: vi.fn(),
            onCopy: vi.fn(),
            onNotice: vi.fn(),
          }}
        />
      );
    }

    app = await mount(<Host />);
    const handle = app.container.querySelector<HTMLButtonElement>(
      '[aria-label="调整顺序：第一项"]',
    )!;
    // 空格抓取 -> 右移两步 (1->2->3) -> 空格放下触发保存失败
    await act(() => {
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    });
    await act(() => {
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    await act(() => {
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    // 预览期间 DOM 实时呈现 [2, 3, 1]，但外部状态保持 [1, 2, 3] 不被半途污染
    expect(
      [...app.container.querySelectorAll<HTMLElement>('li[data-sortable-id]')].map((el) =>
        Number(el.dataset.sortableId),
      ),
    ).toEqual([2, 3, 1]);
    expect(currentItems.map((item) => item.id)).toEqual([1, 2, 3]);
    expect(api.reorderBookmarks).not.toHaveBeenCalled();

    await act(async () => {
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      await Promise.resolve();
    });
    expect(api.reorderBookmarks).toHaveBeenCalledWith([2, 3, 1]);
    // 必须完整回滚回 [1, 2, 3] 而不是 [2, 3, 1]
    expect(currentItems.map((item) => item.id)).toEqual([1, 2, 3]);
    expect(
      [...app.container.querySelectorAll<HTMLElement>('li[data-sortable-id]')].map((el) =>
        Number(el.dataset.sortableId),
      ),
    ).toEqual([1, 2, 3]);

    // 拾取步进后按 Escape 取消：零网络请求、零外部状态写入，DOM 恢复 [1, 2, 3]
    vi.mocked(api.reorderBookmarks).mockClear();
    await act(() => {
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(
      [...app.container.querySelectorAll<HTMLElement>('li[data-sortable-id]')].map((el) =>
        Number(el.dataset.sortableId),
      ),
    ).toEqual([2, 1, 3]);
    await act(() => {
      handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(api.reorderBookmarks).not.toHaveBeenCalled();
    expect(currentItems.map((item) => item.id)).toEqual([1, 2, 3]);
    expect(
      [...app.container.querySelectorAll<HTMLElement>('li[data-sortable-id]')].map((el) =>
        Number(el.dataset.sortableId),
      ),
    ).toEqual([1, 2, 3]);
  });
});
