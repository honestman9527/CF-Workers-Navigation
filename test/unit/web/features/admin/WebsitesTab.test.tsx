import type { Bookmark, Settings } from '@shared/api/types';

import { Provider, createStore } from 'jotai';
import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { Toaster } from '@/components/ui/toast';
import { WebsitesTab } from '@/features/admin/WebsitesTab';

import { buttonWithText, click, fill, mount, pressKey } from '../../render';

const mocks = vi.hoisted(() => ({ auth: { logout: vi.fn() } }));
vi.mock('@/features/auth/useAuthContext', () => ({ useAuthContext: () => mocks.auth }));
vi.mock('@/api/client', async () => {
  const { ApiError } = await import('@shared/api/client');
  return {
    api: {
      getBookmarks: vi.fn(),
      searchBookmarks: vi.fn(),
      getTags: vi.fn(),
      getCategories: vi.fn(),
      getSettings: vi.fn(),
      updateBookmark: vi.fn(),
      createBookmark: vi.fn(),
      copyBookmark: vi.fn(),
      reorderBookmarks: vi.fn(),
    },
    ApiError,
  };
});

const defaultSettings: Settings = {
  defaultCategoryVisibility: 'public',
  defaultBookmarkVisibility: 'public',
  faviconProxyUrl: 'https://icon.horse/icon/{domain}',
  faviconProxyEnabled: true,
  searchEngines: [],
  defaultEngineId: 'google',
  backgroundImageUrl: '',
  backgroundImageEnabled: false,
};

function makeRow(id: number, title: string, sortOrder: number): Bookmark {
  return {
    id,
    title,
    url: `https://site-${id}.example.com`,
    tags: [],
    categoryId: 2,
    archivedAt: null,
    deletedAt: null,
    sortOrder,
    visibility: 'public',
    effectiveVisibility: 'public',
    description: null,
    iconUrl: null,
    categorySlug: 'dev',
    categoryName: '开发',
    createdAt: '2026-10-01 00:00:00',
    updatedAt: '2026-10-01 00:00:00',
  };
}

async function mountTab() {
  return mount(
    <Provider store={createStore()}>
      <WebsitesTab />
      <Toaster />
    </Provider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getBookmarks).mockResolvedValue({ items: [], total: 0, nextCursor: null });
  vi.mocked(api.searchBookmarks).mockResolvedValue({ items: [], total: 0, nextCursor: null });
  vi.mocked(api.getTags).mockResolvedValue([]);
  vi.mocked(api.getCategories).mockResolvedValue([]);
  vi.mocked(api.getSettings).mockResolvedValue(defaultSettings);
});

it('加载失败显示错误和重试，不误报为空结果，重试成功后恢复列表', async () => {
  vi.mocked(api.getBookmarks)
    .mockRejectedValueOnce(new Error('连接失败'))
    .mockResolvedValueOnce({ items: [makeRow(1, '已恢复站点', 0)], total: 1, nextCursor: null });
  const { container } = await mountTab();
  expect(container.textContent).toContain('连接失败');
  expect(container.textContent).not.toContain('没有符合条件的书签');

  await click(buttonWithText(container, '重试'));
  expect(container.textContent).toContain('已恢复站点');
  expect(container.textContent).not.toContain('连接失败');
});

it.each([
  { method: 'getCategories', label: '分类' },
  { method: 'getTags', label: '标签' },
] as const)('$label 索引首次失败有独立重试入口', async ({ method, label }) => {
  vi.mocked(api[method]).mockRejectedValueOnce(new Error(`${label}网络中断`));
  const { container } = await mountTab();
  expect(container.textContent).toContain(`${label}加载失败：${label}网络中断`);
  await click(buttonWithText(container, '重试'));
  expect(api[method]).toHaveBeenCalledTimes(2);
  expect(container.textContent).not.toContain(`${label}网络中断`);
});

it('状态筛选保持单选，重复点击不清空，且支持方向键切换焦点', async () => {
  const { container } = await mountTab();
  const allBtn = buttonWithText(container, '全部');
  await click(allBtn);
  expect(allBtn.getAttribute('aria-pressed')).toBe('true');

  allBtn.focus();
  await pressKey(allBtn, 'ArrowRight');
  expect(document.activeElement).toBe(buttonWithText(container, '使用中'));

  await click(buttonWithText(container, '使用中'));
  expect(api.getBookmarks).toHaveBeenLastCalledWith(
    expect.objectContaining({ view: 'active' }),
    expect.any(AbortSignal),
  );

  await click(buttonWithText(container, '已归档'));
  expect(api.getBookmarks).toHaveBeenLastCalledWith(
    expect.objectContaining({ view: 'archive' }),
    expect.any(AbortSignal),
  );
  const pressedStates = [...container.querySelectorAll<HTMLElement>('[aria-pressed="true"]')];
  expect(pressedStates).toHaveLength(1);
});

it('新增书签后刷新列表与索引并关闭编辑器；标签刷新失败时保留原筛选项', async () => {
  vi.mocked(api.getTags)
    .mockResolvedValueOnce([{ id: 1, name: '保留标签', slug: 'kept', bookmarkCount: 1 }])
    .mockRejectedValueOnce(new Error('刷新断网'));
  vi.mocked(api.createBookmark).mockResolvedValue(makeRow(2, '新增网站', 0));
  const { container } = await mountTab();

  await click(buttonWithText(container, '添加书签'));
  await act(async () => {
    await import('@/features/bookmarks/BookmarkForm');
  });
  await fill(document.querySelector<HTMLInputElement>('#bookmark-url')!, 'https://new.example.com');
  await fill(document.querySelector<HTMLInputElement>('#bookmark-title')!, '新增网站');
  await click(document.querySelector<HTMLButtonElement>('form button[type="submit"]')!);

  expect(api.createBookmark).toHaveBeenCalledWith(
    expect.objectContaining({ title: '新增网站', url: 'https://new.example.com' }),
  );
  expect(document.body.textContent).toContain('书签已创建');
  expect(document.querySelector('#bookmark-url')).toBeNull();
  expect(container.textContent).toContain('标签加载失败：刷新断网');

  await click(container.querySelector<HTMLElement>('[aria-label="按标签筛选"]')!);
  expect(document.querySelector('[role="listbox"]')?.textContent).toContain('保留标签');
  await click(
    [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((option) =>
      option.textContent?.includes('保留标签'),
    )!,
  );
  expect(api.getBookmarks).toHaveBeenLastCalledWith(
    expect.objectContaining({ tag: 'kept' }),
    expect.any(AbortSignal),
  );

  let finish!: (value: []) => void;
  vi.mocked(api.getTags).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const retry = buttonWithText(container, '重试');
  await click(retry);
  await click(retry);
  expect(api.getTags).toHaveBeenCalledTimes(3);
  await act(() => finish([]));
});

it('后台复制到分类刷新列表与分类/标签索引并提示成功', async () => {
  vi.mocked(api.getCategories).mockResolvedValue([
    {
      id: 10,
      name: '常用',
      slug: 'common',
      parentId: null,
      systemKey: 'common',
      icon: 'Star',
      sortOrder: 0,
      bookmarkCount: 0,
      visibility: 'public',
      effectiveVisibility: 'public',
    },
  ]);
  const bookmark = {
    ...makeRow(1, '网站', 0),
    categoryId: null,
    categorySlug: null,
    categoryName: null,
  };
  vi.mocked(api.getBookmarks).mockResolvedValue({ items: [bookmark], total: 1, nextCursor: null });
  vi.mocked(api.copyBookmark).mockResolvedValue({
    ...bookmark,
    id: 2,
    categoryId: 10,
    categorySlug: 'common',
    categoryName: '常用',
  });

  const { container } = await mountTab();
  await click(container.querySelector<HTMLElement>('[aria-label="复制到分类：网站"]')!);
  await click(
    [...document.querySelectorAll<HTMLButtonElement>('button')].find((btn) =>
      btn.textContent?.includes('复制到「常用」'),
    )!,
  );
  expect(api.copyBookmark).toHaveBeenCalledWith(1, 10);
  expect(api.getBookmarks).toHaveBeenCalledTimes(2);
  expect(api.getTags).toHaveBeenCalledTimes(2);
  expect(api.getCategories).toHaveBeenCalledTimes(2);
  expect(document.body.textContent).toContain('已复制到「常用」');
});

it('选中分类直属筛选后可排序并持久化，失败回滚，切换视图忽略过期响应', async () => {
  vi.mocked(api.getCategories).mockResolvedValue([
    {
      id: 1,
      name: '工具',
      slug: 'tools',
      parentId: null,
      systemKey: null,
      icon: null,
      sortOrder: 0,
      bookmarkCount: 1,
      visibility: 'public',
      effectiveVisibility: 'public',
    },
    {
      id: 2,
      name: '开发',
      slug: 'dev',
      parentId: 1,
      systemKey: null,
      icon: null,
      sortOrder: 0,
      bookmarkCount: 2,
      visibility: 'public',
      effectiveVisibility: 'public',
    },
  ]);
  vi.mocked(api.getBookmarks).mockResolvedValue({
    items: [makeRow(10, '第一站', 0), makeRow(20, '第二站', 1)],
    total: 2,
    nextCursor: null,
  });
  vi.mocked(api.reorderBookmarks).mockResolvedValueOnce(undefined);

  const { container } = await mountTab();
  await click(buttonWithText(container, '使用中'));
  await click(container.querySelector<HTMLElement>('[aria-label="筛选分类"]')!);
  await click(
    [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((btn) =>
      btn.textContent?.includes('工具'),
    )!,
  );
  expect(container.textContent).toContain('勾选「仅直属」');
  await click(
    [...container.querySelectorAll<HTMLElement>('label')]
      .find((el) => el.textContent?.includes('仅直属'))!
      .querySelector<HTMLElement>('[role="checkbox"]')!,
  );
  expect(api.getBookmarks).toHaveBeenLastCalledWith(
    expect.objectContaining({ view: 'active', category: 'tools', categoryOnly: true }),
    expect.any(AbortSignal),
  );

  const rowTitles = () =>
    [...container.querySelectorAll('tbody tr')].map((tr) => tr.textContent ?? '');

  await click(container.querySelector<HTMLElement>('[aria-label="上移：第二站"]')!);
  expect(api.reorderBookmarks).toHaveBeenCalledWith([20, 10]);
  expect(rowTitles()[0]).toContain('第二站');
  expect(document.body.textContent).toContain('排序已更新');

  // 失败自动回滚回 [20, 10]
  vi.mocked(api.reorderBookmarks).mockRejectedValueOnce(new Error('保存失败'));
  await click(container.querySelector<HTMLElement>('[aria-label="上移：第一站"]')!);
  expect(rowTitles()[0]).toContain('第二站');
  expect(document.body.textContent).toContain('保存失败');

  // 跨视图切换竞态：迟到失败不覆盖且不弹出过期错误
  let rejectStale!: (error: Error) => void;
  vi.mocked(api.reorderBookmarks).mockImplementationOnce(
    () =>
      new Promise<void>((_, reject) => {
        rejectStale = reject;
      }),
  );
  await click(container.querySelector<HTMLElement>('[aria-label="上移：第一站"]')!);
  await click(buttonWithText(container, '已归档'));
  await act(async () => {
    rejectStale(new Error('过期请求失败'));
    await Promise.resolve();
  });
  expect(document.body.textContent).not.toContain('过期请求失败');
});
