import type { ReactNode } from 'react';

import type { NavigationSearch } from '@/features/navigation/search';
import type { Bookmark, Category } from '@shared/api/types';

import { FRONT_SIDEBAR_STORAGE_KEY, VIEW_DENSITY_STORAGE_KEY } from '@shared';
import { Provider, createStore } from 'jotai';
import { act, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { Toaster } from '@/components/ui/toast';
import { readBootstrapSnapshot, seedBootstrapSnapshot } from '@/features/bootstrap/store';
import { createBookmarkFeedCache } from '@/features/navigation/bookmarkFeedCache';
import { FeedContent } from '@/features/navigation/BookmarkSection';
import { NavigationPage } from '@/features/navigation/NavigationPage';
import { AppearanceDomSync } from '@/hooks/useAppearance';

import { buttonWithText, click, fill, mount, pressKey } from '../../render';

const { auth, route, navigate } = vi.hoisted(() => ({
  auth: { authed: false, logout: vi.fn() },
  route: {
    search: {} as NavigationSearch,
    key: 'initial',
    nextKey: 0,
    setSearch: (_value: NavigationSearch, _key?: string) => {},
  },
  navigate: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({ useSearch: () => route.search }),
  useLocation: () => ({ state: { __TSR_key: route.key }, href: '/', search: route.search }),
  useNavigate: () => navigate,
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));
vi.mock('@/features/auth/useAuthContext', () => ({ useAuthContext: () => auth }));
vi.mock('@/features/layout/BrandIcon', () => ({
  BrandIcon: () => <span data-testid="brand-icon" />,
}));
vi.mock('@/api/client', async () => {
  const { ApiError } = await import('@shared/api/client');
  return {
    api: {
      getBookmarks: vi.fn(),
      searchBookmarks: vi.fn(),
      getCategories: vi.fn(),
      getTags: vi.fn(),
      getPublicSettings: vi.fn(),
      updateBookmark: vi.fn(),
      copyBookmark: vi.fn(),
      reorderBookmarks: vi.fn(),
      deleteBookmark: vi.fn(),
    },
    ApiError,
  };
});

const originalScrollIntoView = Element.prototype.scrollIntoView;

function makeBookmark(overrides: Partial<Bookmark> = {}): Bookmark {
  return {
    id: 1,
    title: 'Cloudflare Docs',
    url: 'https://developers.cloudflare.com',
    description: '边缘计算与 Workers 官方文档',
    iconUrl: null,
    sortOrder: 0,
    visibility: 'public',
    effectiveVisibility: 'public',
    categoryId: 2,
    categorySlug: 'dev',
    categoryName: '开发文档',
    tags: ['Workers', 'Edge', 'TypeScript', 'ExtraTag'],
    archivedAt: null,
    deletedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeCategory(overrides: Partial<Category> = {}): Category {
  return {
    id: 1,
    parentId: null,
    systemKey: null,
    name: '工程工具',
    slug: 'tools',
    icon: null,
    sortOrder: 1,
    bookmarkCount: 2,
    visibility: 'public',
    effectiveVisibility: 'public',
    ...overrides,
  };
}

function Host({
  initial = {},
  store: providedStore,
}: {
  initial?: NavigationSearch;
  store?: ReturnType<typeof createStore>;
}) {
  const [store] = useState(() => providedStore ?? createStore());
  const [location, setLocation] = useState({ search: initial, key: 'initial' });
  route.search = location.search;
  route.key = location.key;
  route.setSearch = (search, key) =>
    setLocation({ search, key: key ?? `entry-${++route.nextKey}` });
  return (
    <Provider store={store}>
      <AppearanceDomSync />
      <NavigationPage />
      <Toaster />
    </Provider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  route.nextKey = 0;
  auth.authed = false;
  Element.prototype.scrollIntoView = vi.fn();
  window.scrollTo = vi.fn();
  vi.spyOn(window, 'open').mockImplementation(() => null);
  navigate.mockImplementation(
    ({
      search,
    }: {
      search?: NavigationSearch | ((prev: NavigationSearch) => NavigationSearch);
    }) => {
      if (search) route.setSearch(typeof search === 'function' ? search(route.search) : search);
      return Promise.resolve();
    },
  );
  vi.mocked(api.getCategories).mockResolvedValue([
    makeCategory({
      id: 10,
      name: '常用',
      slug: 'common',
      systemKey: 'common',
      icon: 'Star',
      sortOrder: 0,
      bookmarkCount: 2,
    }),
    makeCategory({ id: 1, name: '工程工具', slug: 'tools', bookmarkCount: 1 }),
    makeCategory({
      id: 2,
      parentId: 1,
      name: '开发文档',
      slug: 'dev',
      bookmarkCount: 3,
      visibility: 'private',
      effectiveVisibility: 'private',
    }),
    makeCategory({ id: 3, name: '设计灵感', slug: 'design', bookmarkCount: 2 }),
  ]);
  vi.mocked(api.getTags).mockResolvedValue([
    { id: 1, name: 'Workers', slug: 'workers', bookmarkCount: 2 },
    { id: 2, name: 'Edge', slug: 'edge', bookmarkCount: 1 },
  ]);
  vi.mocked(api.getPublicSettings).mockResolvedValue({
    searchEngines: [],
    defaultEngineId: 'google',
    backgroundImageUrl: 'https://example.com/bg.jpg',
    backgroundImageEnabled: true,
  });
  vi.mocked(api.getBookmarks).mockResolvedValue({
    items: [
      makeBookmark(),
      makeBookmark({
        id: 2,
        title: '内部控制台',
        url: 'https://internal.example.com',
        visibility: 'private',
        effectiveVisibility: 'private',
        tags: ['Ops'],
      }),
    ],
    nextCursor: null,
  });
  vi.mocked(api.searchBookmarks).mockResolvedValue({
    items: [
      makeBookmark({ id: 9, title: 'Vite 官方文档', url: 'https://vite.dev', tags: ['Vite'] }),
    ],
    nextCursor: null,
  });
  vi.mocked(api.deleteBookmark).mockResolvedValue(undefined);
});

afterEach(() => {
  Element.prototype.scrollIntoView = originalScrollIntoView;
  vi.restoreAllMocks();
});

it('支持卡片/图标视图模式切换并持久化到 localStorage', async () => {
  const { container } = await mount(<Host />);
  expect(container.querySelector('li[data-density="comfortable"]')).not.toBeNull();
  await click(container.querySelector<HTMLElement>('[aria-label="图标视图"]')!);
  expect(localStorage.getItem(VIEW_DENSITY_STORAGE_KEY)).toBe('compact');
  expect(container.querySelector('li[data-density="compact"]')).not.toBeNull();
});

it('卡片展示最多 3 个标签微章、所属分类与私有标识，支持 +N 展开与点击切换筛选', async () => {
  vi.mocked(api.searchBookmarks).mockResolvedValue({
    items: [
      makeBookmark(),
      makeBookmark({
        id: 2,
        title: '内部控制台',
        url: 'https://internal.example.com',
        visibility: 'private',
        effectiveVisibility: 'private',
        tags: ['Ops'],
      }),
    ],
    nextCursor: null,
  });
  const { container } = await mount(<Host initial={{ mode: 'site', q: 'Cloudflare' }} />);
  const currentFirstCard = () => container.querySelectorAll('li')[0]!;
  expect(currentFirstCard().textContent).toContain('开发文档');
  expect(currentFirstCard().textContent).toContain('Workers');
  expect(currentFirstCard().textContent).toContain('Edge');
  expect(currentFirstCard().textContent).toContain('TypeScript');
  expect(currentFirstCard().textContent).not.toContain('ExtraTag');
  expect(currentFirstCard().textContent).toContain('+1');

  expect(container.querySelectorAll('li')[1]!.textContent).toContain('私有');

  await click(buttonWithText(currentFirstCard(), 'Workers'));
  expect(route.search).toMatchObject({ mode: 'site', tag: 'workers' });
  expect(buttonWithText(currentFirstCard(), 'Workers').getAttribute('aria-pressed')).toBe('true');

  await click(buttonWithText(currentFirstCard(), 'Workers'));
  expect(route.search.tag).toBeUndefined();

  await click(
    currentFirstCard().querySelector<HTMLElement>(
      '[aria-label="查看其余 1 个标签：Cloudflare Docs"]',
    )!,
  );
  const extraPopup = document.querySelector<HTMLElement>(
    '[aria-label="更多标签：Cloudflare Docs"]',
  )!;
  await click(buttonWithText(extraPopup, 'ExtraTag'));
  expect(route.search).toMatchObject({ mode: 'site', tag: 'extratag' });
});

it('管理员可通过卡片菜单复制到分类、编辑或移入回收站', async () => {
  auth.authed = true;
  vi.mocked(api.getBookmarks).mockResolvedValue({
    items: [
      makeBookmark({
        id: 1,
        title: 'Cloudflare Docs',
        categoryId: 2,
        categorySlug: 'dev',
        categoryName: '开发文档',
        visibility: 'public',
        effectiveVisibility: 'private',
      }),
    ],
    nextCursor: null,
  });
  vi.mocked(api.copyBookmark).mockResolvedValue(
    makeBookmark({
      id: 100,
      categoryId: 10,
      categorySlug: 'common',
      categoryName: '常用',
      visibility: 'private',
      effectiveVisibility: 'private',
    }),
  );

  const { container } = await mount(<Host initial={{ category: 'dev' }} />);
  const menuItem = (text: string) =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (node) => node.textContent?.trim() === text,
    )!;
  const getMoreTrigger = () =>
    container.querySelector<HTMLButtonElement>('[aria-label="更多操作：Cloudflare Docs"]')!;

  // 1. 复制到分类（禁选当前分类 + 继承私有提示 + Escape 恢复焦点 + 一键复制到常用）
  await click(getMoreTrigger());
  await click(menuItem('复制到分类'));
  const popup = document.querySelector<HTMLElement>(
    '[aria-label="复制「Cloudflare Docs」到分类"]',
  )!;
  expect(popup.textContent).toContain('继承了私有权限');
  const currentOption = [...popup.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((el) =>
    el.textContent?.includes('开发文档'),
  )!;
  expect(currentOption.getAttribute('aria-disabled')).toBe('true');

  await pressKey(document.activeElement!, 'Escape');
  expect(document.activeElement).toBe(getMoreTrigger());

  await click(getMoreTrigger());
  await click(menuItem('复制到分类'));
  await click(
    buttonWithText(
      document.querySelector<HTMLElement>('[aria-label="复制「Cloudflare Docs」到分类"]')!,
      '复制到「常用」',
    ),
  );
  expect(api.copyBookmark).toHaveBeenCalledWith(1, 10);
  expect(document.body.textContent).toContain('已复制到「常用」');

  // 2. 编辑书签
  await click(getMoreTrigger());
  await click(menuItem('编辑书签'));
  await act(() => vi.dynamicImportSettled());
  await act(async () => {});
  const editDialog = document
    .querySelector<HTMLElement>('#bookmark-title')!
    .closest('[role="dialog"]') as HTMLElement;
  expect(editDialog.querySelector<HTMLInputElement>('#bookmark-title')?.value).toBe(
    'Cloudflare Docs',
  );
  await click(buttonWithText(editDialog, '取消'));
  expect(document.querySelector('#bookmark-title')).toBeNull();

  // 3. 移入回收站
  await click(getMoreTrigger());
  await click(menuItem('移入回收站'));
  expect(document.body.textContent).toContain('移入回收站「Cloudflare Docs」？');
  const confirmButton = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (btn) => btn.textContent?.trim() === '确认移入回收站',
  )!;
  await click(confirmButton);
  expect(api.deleteBookmark).toHaveBeenCalledWith(1);
  expect(document.body.textContent).toContain('已移入回收站，可在后台恢复');
});

it('移动端抽屉完整保留两级分类树折叠/展开、选择跳转与底部工具栏', async () => {
  const { container } = await mount(<Host />);
  await click(container.querySelector<HTMLElement>('[aria-label="打开分类导航"]')!);
  await act(() => vi.dynamicImportSettled());
  const drawer = document.querySelector<HTMLElement>('[aria-label="分类导航抽屉"]')!;
  expect(drawer.querySelector('[aria-label="管理员登录"]')?.textContent?.trim()).toBe('登录');
  expect(drawer.querySelector('[aria-label="外观与主题设置"]')).not.toBeNull();

  const toggle = drawer.querySelector<HTMLButtonElement>('[aria-label="展开 工程工具"]')!;
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  await click(toggle);
  expect(drawer.textContent).toContain('开发文档');
  await click(buttonWithText(drawer, '开发文档'));
  expect(route.search).toMatchObject({ category: 'dev' });
});

it('前台外观菜单同步主题与主题色到根节点，壁纸遮罩自动生效', async () => {
  const { container } = await mount(<Host />);
  expect(document.documentElement.classList.contains('has-background')).toBe(true);
  expect(document.documentElement.style.getPropertyValue('--bg-overlay-opacity')).toBe('0.72');
  expect(container.querySelectorAll('[aria-label="外观与主题设置"]')).toHaveLength(1);

  const trigger = container.querySelector<HTMLButtonElement>('[aria-label="外观与主题设置"]')!;
  await click(trigger);
  const darkRadio = [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((el) =>
    el.textContent?.includes('暗色'),
  )!;
  await click(darkRadio);
  expect(document.documentElement.classList.contains('dark')).toBe(true);

  if (trigger.getAttribute('aria-expanded') !== 'true') await click(trigger);
  const amberRadio = [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((el) =>
    el.textContent?.includes('暖珀微光'),
  )!;
  await click(amberRadio);
  expect(document.documentElement.dataset.palette).toBe('amber');
});

it('桌面侧边栏折叠后保留焦点、持久化并支持图标导航、Ctrl+B 与命令面板切换', async () => {
  const { container } = await mount(<Host />);
  const sidebar = container.querySelector<HTMLElement>('#front-sidebar')!;
  expect(sidebar.dataset.state).toBe('expanded');

  const toggle = container.querySelector<HTMLButtonElement>('[aria-label="收起侧边栏"]')!;
  toggle.focus();
  await click(toggle);

  expect(sidebar.dataset.state).toBe('collapsed');
  expect(localStorage.getItem(FRONT_SIDEBAR_STORAGE_KEY)).toBe('false');
  const expandedToggle = container.querySelector<HTMLButtonElement>('[aria-label="展开侧边栏"]')!;
  expect(expandedToggle).toBe(toggle);
  expect(document.activeElement).toBe(expandedToggle);

  await click(
    container.querySelector<HTMLButtonElement>(
      'nav[data-collapsed="true"] [aria-label="设计灵感"]',
    )!,
  );
  expect(route.search).toMatchObject({ category: 'design' });

  await pressKey(window, 'b', { ctrlKey: true });
  expect(sidebar.dataset.state).toBe('expanded');
  expect(localStorage.getItem(FRONT_SIDEBAR_STORAGE_KEY)).toBe('true');

  await pressKey(window, 'k', { metaKey: true });
  await act(() => vi.dynamicImportSettled());
  const cmdInput = document.querySelector<HTMLInputElement>(
    '[aria-label="全局命令面板"] input[role="combobox"]',
  )!;
  await fill(cmdInput, '收起侧边栏');
  await pressKey(cmdInput, 'Enter');
  expect(sidebar.dataset.state).toBe('collapsed');
});

it('图标视图下访客方格支持聚焦 Tooltip 与 Esc 关闭；管理员保留方格菜单与排序模式', async () => {
  localStorage.setItem(VIEW_DENSITY_STORAGE_KEY, 'compact');
  const guest = await mount(<Host />);

  const cards = [...guest.container.querySelectorAll<HTMLElement>('li[data-density="compact"]')];
  expect(cards).toHaveLength(2);
  for (const card of cards) {
    expect(card.querySelector('button')).toBeNull();
    expect(card.textContent).not.toContain('边缘计算与 Workers 官方文档');
  }

  const privateLink = cards[1].querySelector<HTMLAnchorElement>('a')!;
  expect(privateLink.getAttribute('aria-label')).toBe('打开 内部控制台（私有）');
  await act(async () => privateLink.focus());
  const tooltip = document.querySelector<HTMLElement>('[role="tooltip"]')!;
  expect(privateLink.getAttribute('aria-describedby')).toBe(tooltip.id);
  expect(tooltip.textContent).toContain('内部控制台');
  expect(tooltip.textContent).toContain('私有');

  await pressKey(document, 'Escape');
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  await guest.cleanup();

  auth.authed = true;
  const admin = await mount(<Host />);
  const section = admin.container.querySelector<HTMLElement>('#section-category-common-direct')!;
  const moreBtn = section.querySelector<HTMLButtonElement>(
    '[aria-label="更多操作：Cloudflare Docs"]',
  )!;
  await click(moreBtn);
  expect(
    [...document.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent?.trim()),
  ).toEqual(['复制到分类', '编辑书签', '移入回收站']);

  await click(moreBtn);
  await click(buttonWithText(section, '排序'));
  expect(section.querySelector('[aria-label="调整顺序：Cloudflare Docs"]')).not.toBeNull();
  expect(section.querySelector('li a')?.textContent).toContain('Cloudflare Docs');
  await click(buttonWithText(section, '完成排序'));
  expect(section.querySelector('[aria-label="更多操作：Cloudflare Docs"]')).not.toBeNull();
});

it('视图密度、搜索模式与主题切换完成后触发原生 View Transition 并保留有效键盘焦点', async () => {
  const startViewTransition = vi.fn((arg: { update: () => void; types?: string[] }) => {
    arg.update();
    return { finished: Promise.resolve() };
  });
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: startViewTransition,
  });

  try {
    const { container } = await mount(<Host />);

    const compactBtn = container.querySelector<HTMLButtonElement>('[aria-label="图标视图"]')!;
    compactBtn.focus();
    await click(compactBtn);
    expect(localStorage.getItem(VIEW_DENSITY_STORAGE_KEY)).toBe('compact');
    expect(document.activeElement).toBe(compactBtn);
    expect(startViewTransition.mock.calls.at(-1)?.[0]).toMatchObject({ types: ['fade'] });

    const webModeBtn = buttonWithText(container, '网页');
    webModeBtn.focus();
    await click(webModeBtn);
    expect(route.search.mode).toBe('web');
    expect(document.activeElement).not.toBe(document.body);

    await click(container.querySelector<HTMLButtonElement>('[aria-label="外观与主题设置"]')!);
    const darkRadio = [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find((el) =>
      el.textContent?.includes('暗色'),
    )!;
    darkRadio.focus();
    await click(darkRadio);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(startViewTransition.mock.calls.at(-1)?.[0]).toMatchObject({ types: ['ripple'] });
    expect(document.activeElement).not.toBe(document.body);
  } finally {
    delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
  }
});

it('键盘排序多步预览后保存失败精确回滚，按 Escape 取消零请求并恢复原序', async () => {
  vi.mocked(api.reorderBookmarks).mockRejectedValueOnce(new Error('保存失败'));
  const initial = [
    makeBookmark({ id: 1, title: '第一项', sortOrder: 0 }),
    makeBookmark({ id: 2, title: '第二项', sortOrder: 1 }),
    makeBookmark({ id: 3, title: '第三项', sortOrder: 2 }),
  ];
  let currentItems = initial;

  function SortHost() {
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
          loadMore: vi.fn(),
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

  const { container } = await mount(<SortHost />);
  const handle = container.querySelector<HTMLButtonElement>('[aria-label="调整顺序：第一项"]')!;
  const domIds = () =>
    [...container.querySelectorAll<HTMLElement>('li[data-sortable-id]')].map((el) =>
      Number(el.dataset.sortableId),
    );

  await pressKey(handle, ' ');
  await pressKey(handle, 'ArrowRight');
  await pressKey(handle, 'ArrowRight');
  expect(domIds()).toEqual([2, 3, 1]);
  expect(currentItems.map((item) => item.id)).toEqual([1, 2, 3]);
  expect(api.reorderBookmarks).not.toHaveBeenCalled();

  await act(async () => {
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    await Promise.resolve();
  });
  expect(api.reorderBookmarks).toHaveBeenCalledWith([2, 3, 1]);
  expect(currentItems.map((item) => item.id)).toEqual([1, 2, 3]);
  expect(domIds()).toEqual([1, 2, 3]);

  vi.mocked(api.reorderBookmarks).mockClear();
  await pressKey(handle, ' ');
  await pressKey(handle, 'ArrowRight');
  expect(domIds()).toEqual([2, 1, 3]);
  await pressKey(handle, 'Escape');
  expect(api.reorderBookmarks).not.toHaveBeenCalled();
  expect(domIds()).toEqual([1, 2, 3]);
});

it('冷启动预取快照直接命中分类、标签与书签缓存，超百条分组按需续拉并销毁快照', async () => {
  const store = createStore();
  const firstBookmark = makeBookmark({ id: 101, title: 'Cloudflare Docs' });
  const secondBookmark = makeBookmark({ id: 102, title: '内部控制台' });
  seedBootstrapSnapshot(store, {
    authed: false,
    settings: {
      searchEngines: [],
      defaultEngineId: 'google',
      backgroundImageUrl: '',
      backgroundImageEnabled: false,
    },
    categories: [
      makeCategory({
        id: 10,
        name: '常用',
        slug: 'common',
        systemKey: 'common',
        icon: 'Star',
        sortOrder: 0,
        bookmarkCount: 2,
      }),
      makeCategory({
        id: 11,
        parentId: 10,
        name: '参考文档',
        slug: 'docs',
        sortOrder: 1,
        bookmarkCount: 0,
      }),
    ],
    tags: [{ id: 1, name: 'Workers', slug: 'workers', bookmarkCount: 2 }],
    initialFeeds: [
      {
        category: 'common',
        categoryOnly: true,
        page: { items: [firstBookmark], nextCursor: 'page-2' },
      },
      {
        category: 'docs',
        categoryOnly: true,
        page: { items: [], nextCursor: null },
      },
    ],
  });
  vi.mocked(api.getBookmarks).mockResolvedValueOnce({
    items: [secondBookmark],
    nextCursor: null,
  });

  const { container } = await mount(<Host store={store} />);

  expect(api.getCategories).not.toHaveBeenCalled();
  expect(api.getTags).not.toHaveBeenCalled();
  expect(api.getBookmarks).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Cloudflare Docs');
  expect(container.textContent).not.toContain('内部控制台');
  await click(buttonWithText(container, '加载更多网站'));
  expect(api.getBookmarks).toHaveBeenCalledTimes(1);
  expect(api.getBookmarks).toHaveBeenCalledWith(
    expect.objectContaining({ category: 'common', categoryOnly: true, cursor: 'page-2' }),
    expect.any(AbortSignal),
  );
  expect(container.textContent).toContain('Cloudflare Docs');
  expect(container.textContent).toContain('内部控制台');
  expect(readBootstrapSnapshot(store, false)).toBeNull();
});
