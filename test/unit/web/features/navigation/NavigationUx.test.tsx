import type { ReactNode } from 'react';

import type { NavigationSearch } from '@/features/navigation/search';
// @vitest-environment jsdom
import type { Bookmark, Category } from '@shared/api/types';

import {
  BG_BLUR_STORAGE_KEY,
  CUSTOM_PALETTE_COLOR_STORAGE_KEY,
  FRONT_SIDEBAR_STORAGE_KEY,
  PALETTE_STORAGE_KEY,
  VIEW_DENSITY_STORAGE_KEY,
} from '@shared';
import { Provider, createStore } from 'jotai';
import { act, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { Toaster } from '@/components/ui/toast';
import { readBootstrapSnapshot, seedBootstrapSnapshot } from '@/features/bootstrap/store';
import { NavigationPage } from '@/features/navigation/NavigationPage';
import {
  bgBlurAtom,
  bgOverlayOpacityAtom,
  customPaletteColorAtom,
  frontSidebarOpenAtom,
  paletteAtom,
  themeAtom,
  viewDensityAtom,
} from '@/features/settings/store';
import { AppearanceDomSync } from '@/hooks/useAppearance';

import { buttonWithText, click, fill, mount } from '../../render';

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
vi.mock('@/api/client', () => ({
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
  ApiError: class extends Error {},
}));

let app: Awaited<ReturnType<typeof mount>>;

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
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
  document.documentElement.className = 'light';
  document.documentElement.dataset.palette = 'indigo';
  delete document.documentElement.dataset.frontSidebar;
  document.documentElement.style.removeProperty('--bg-overlay-opacity');
  document.documentElement.style.removeProperty('--bg-image');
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

afterEach(async () => {
  await app?.cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('支持卡片/图标视图模式切换并持久化到 localStorage', async () => {
  const store = createStore();
  store.set(viewDensityAtom, 'comfortable');
  app = await mount(<Host store={store} />);
  expect(app.container.querySelector('li[data-density="comfortable"]')).not.toBeNull();
  await click(app.container.querySelector<HTMLElement>('[aria-label="图标视图"]')!);
  expect(store.get(viewDensityAtom)).toBe('compact');
  expect(localStorage.getItem(VIEW_DENSITY_STORAGE_KEY)).toBe('compact');
  expect(app.container.querySelector('li[data-density="compact"]')).not.toBeNull();
});

it('卡片展示最多 3 个可点击标签微章、所属分类与私有标识，支持 +N 展开、激活高亮及命令面板按标签筛选', async () => {
  vi.useRealTimers();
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
  app = await mount(<Host initial={{ mode: 'site', q: 'Cloudflare' }} />);
  const currentFirstCard = () => app.container.querySelectorAll('li')[0]!;
  expect(currentFirstCard().textContent).toContain('开发文档');
  expect(currentFirstCard().textContent).toContain('Workers');
  expect(currentFirstCard().textContent).toContain('Edge');
  expect(currentFirstCard().textContent).toContain('TypeScript');
  expect(currentFirstCard().textContent).not.toContain('ExtraTag');
  expect(currentFirstCard().textContent).toContain('+1');

  const secondCard = app.container.querySelectorAll('li')[1]!;
  expect(secondCard.textContent).toContain('私有');

  // 点击卡片标签激活并高亮，再次点击取消筛选
  await click(buttonWithText(currentFirstCard(), 'Workers'));
  expect(route.search).toMatchObject({ mode: 'site', tag: 'workers' });
  expect(buttonWithText(currentFirstCard(), 'Workers').getAttribute('aria-pressed')).toBe('true');

  await click(buttonWithText(currentFirstCard(), 'Workers'));
  expect(route.search.tag).toBeUndefined();

  // 点击 +1 展开其余标签浮层并点选 ExtraTag
  await click(
    currentFirstCard().querySelector<HTMLElement>(
      '[aria-label="查看其余 1 个标签：Cloudflare Docs"]',
    )!,
  );
  const extraPopup = document.querySelector<HTMLElement>(
    '[aria-label="更多标签：Cloudflare Docs"]',
  )!;
  expect(extraPopup).not.toBeNull();
  await click(buttonWithText(extraPopup, 'ExtraTag'));
  expect(route.search).toMatchObject({ mode: 'site', tag: 'extratag' });

  // 命令面板支持 #标签 检索并切换筛选
  await act(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true }),
    );
  });
  await act(() => vi.dynamicImportSettled());
  const cmdDialog = document.querySelector<HTMLElement>('[aria-label="全局命令面板"]')!;
  const cmdInput = cmdDialog.querySelector<HTMLInputElement>('input')!;
  await fill(cmdInput, '#workers');
  const tagOption = [...cmdDialog.querySelectorAll<HTMLElement>('[role="option"]')].find((el) =>
    el.textContent?.includes('Workers'),
  )!;
  await click(tagOption);
  expect(route.search).toMatchObject({ mode: 'site', tag: 'workers' });
});

it('管理员可通过卡片复制到分类，禁选当前分类并显示继承私有提示与一键复制到常用', async () => {
  vi.useRealTimers();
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

  app = await mount(<Host initial={{ category: 'dev' }} />);
  const menuItem = (text: string) =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (node) => node.textContent?.trim() === text,
    )!;
  const moreTrigger = app.container.querySelector<HTMLButtonElement>(
    '[aria-label="更多操作：Cloudflare Docs"]',
  )!;
  await click(moreTrigger);
  expect(
    [...document.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent?.trim()),
  ).toEqual(['复制到分类', '编辑书签', '移入回收站']);

  await click(menuItem('复制到分类'));
  expect(document.querySelector('[role="menu"]')).toBeNull();
  const popup = document.querySelector<HTMLElement>(
    '[aria-label="复制「Cloudflare Docs」到分类"]',
  )!;
  expect(popup).not.toBeNull();
  expect(popup.textContent).toContain('继承了私有权限');
  const currentOption = [...popup.querySelectorAll<HTMLElement>('[role="treeitem"]')].find((el) =>
    el.textContent?.includes('开发文档'),
  )!;
  expect(currentOption.getAttribute('aria-disabled')).toBe('true');

  // Escape 关闭复制浮层并恢复焦点到卡片更多按钮
  await act(() => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
  });
  expect(document.querySelector('[aria-label="复制「Cloudflare Docs」到分类"]')).toBeNull();
  expect(document.activeElement).toBe(moreTrigger);

  await click(moreTrigger);
  await click(menuItem('复制到分类'));
  const reopenedPopup = document.querySelector<HTMLElement>(
    '[aria-label="复制「Cloudflare Docs」到分类"]',
  )!;
  await click(buttonWithText(reopenedPopup, '复制到「常用」'));
  expect(api.copyBookmark).toHaveBeenCalledWith(1, 10);
  expect(document.body.textContent).toContain('已复制到「常用」');
});

it('管理员可通过卡片菜单编辑或移入回收站，删除确认后刷新列表', async () => {
  vi.useRealTimers();
  auth.authed = true;
  app = await mount(<Host />);
  const menuItem = (text: string) =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (node) => node.textContent?.trim() === text,
    )!;
  const moreTrigger = app.container.querySelector<HTMLButtonElement>(
    '[aria-label="更多操作：Cloudflare Docs"]',
  )!;

  await click(moreTrigger);
  await click(menuItem('编辑书签'));
  await act(() => vi.dynamicImportSettled());
  await act(async () => {});
  const editDialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(editDialog).not.toBeNull();
  expect(editDialog.textContent).toContain('编辑书签');
  expect(editDialog.querySelector<HTMLInputElement>('#bookmark-title')?.value).toBe(
    'Cloudflare Docs',
  );
  await click(buttonWithText(editDialog, '取消'));
  expect(document.querySelector('[role="dialog"]')).toBeNull();

  await click(moreTrigger);
  await click(menuItem('移入回收站'));
  expect(document.body.textContent).toContain('移入回收站「Cloudflare Docs」？');
  const confirmButton = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (btn) => btn.textContent?.trim() === '确认移入回收站',
  )!;
  await click(confirmButton);
  expect(api.deleteBookmark).toHaveBeenCalledWith(1);
  expect(document.body.textContent).toContain('已移入回收站，可在后台恢复');
});

it('移动端抽屉完整保留两级分类树折叠/展开、计数与选择跳转，底部使用统一单行工具栏', async () => {
  app = await mount(<Host />);
  await click(app.container.querySelector<HTMLElement>('[aria-label="打开分类导航"]')!);
  await act(() => vi.dynamicImportSettled());
  const drawer = document.querySelector<HTMLElement>('[aria-label="分类导航抽屉"]')!;
  expect(drawer).not.toBeNull();
  expect(drawer.querySelector('[aria-label="管理员登录"]')?.textContent?.trim()).toBe('登录');
  expect(drawer.querySelector('[aria-label="外观与主题设置"]')).not.toBeNull();
  expect(drawer.querySelector('[aria-label="切换暗色模式"]')).toBeNull();
  expect(drawer.querySelector('[aria-label="切换亮色模式"]')).toBeNull();
  expect(drawer.querySelector('[aria-label="抽屉主题切换"]')).toBeNull();

  const toggle = drawer.querySelector<HTMLButtonElement>('[aria-label="展开 工程工具"]')!;
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  await click(toggle);
  expect(drawer.textContent).toContain('开发文档');
  await click(buttonWithText(drawer, '开发文档'));
  expect(route.search).toMatchObject({ category: 'dev' });
});

it('全局命令面板支持 Cmd/Ctrl+K 唤起、搜索书签、键盘回车跳转、主题色切换与 Esc 关闭', async () => {
  auth.authed = true;
  const store = createStore();
  store.set(paletteAtom, 'indigo');
  app = await mount(<Host store={store} />);

  await act(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true }),
    );
  });
  const dialog = document.querySelector<HTMLElement>('[aria-label="全局命令面板"]')!;
  expect(dialog).not.toBeNull();
  const cmdInput = dialog.querySelector<HTMLInputElement>('input')!;

  // 检索书签并回车打开
  await fill(cmdInput, 'Vite');
  await act(() => vi.advanceTimersByTimeAsync(220));
  expect(api.searchBookmarks).toHaveBeenCalledWith(
    'Vite',
    expect.objectContaining({ view: 'active', limit: 8 }),
    expect.any(AbortSignal),
  );
  await act(() => {
    cmdInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(window.open).toHaveBeenCalledWith('https://vite.dev', '_blank', 'noopener,noreferrer');

  // 再次 Ctrl+K 打开并切换主题色
  await act(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }),
    );
  });
  const dialog2 = document.querySelector<HTMLElement>('[aria-label="全局命令面板"]')!;
  const cmdInput2 = dialog2.querySelector<HTMLInputElement>('input')!;
  await fill(cmdInput2, '翡翠森语');
  await act(() => {
    cmdInput2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(store.get(paletteAtom)).toBe('emerald');
  expect(document.documentElement.dataset.palette).toBe('emerald');
  expect(localStorage.getItem(PALETTE_STORAGE_KEY)).toBe('emerald');
});

it('统一主题与主题色菜单精简去除重复项并应用到根节点，背景遮罩偏好仍自动生效', async () => {
  vi.useRealTimers();
  const store = createStore();
  store.set(paletteAtom, 'indigo');
  store.set(bgOverlayOpacityAtom, 0.72);
  app = await mount(<Host store={store} />);
  expect(document.documentElement.classList.contains('has-background')).toBe(true);
  expect(document.documentElement.style.getPropertyValue('--bg-overlay-opacity')).toBe('0.72');
  // 移动端顶栏不再与 NavigationMenu 重复渲染外观按钮，仅侧栏保留统一入口
  expect(app.container.querySelectorAll('[aria-label="外观与主题设置"]')).toHaveLength(1);

  const trigger = app.container.querySelector<HTMLButtonElement>('[aria-label="外观与主题设置"]')!;
  await click(trigger);
  const popover = document.querySelector<HTMLElement>(
    '[data-slot="popover-content"][aria-label="外观与主题设置"]',
  )!;
  expect(popover).not.toBeNull();
  expect(popover.querySelector('#front-bg-overlay-opacity')).toBeNull();
  expect(popover.querySelector('[aria-label="视图密度"]')).toBeNull();

  const darkRadio = [...popover.querySelectorAll<HTMLElement>('[role="radio"]')].find((el) =>
    el.textContent?.includes('暗色'),
  )!;
  await click(darkRadio);
  expect(store.get(themeAtom)).toBe('dark');
  expect(document.documentElement.classList.contains('dark')).toBe(true);

  if (trigger.getAttribute('aria-expanded') !== 'true') await click(trigger);
  const activePopover = document.querySelector<HTMLElement>(
    '[data-slot="popover-content"][aria-label="外观与主题设置"]',
  )!;
  const amberRadio = [...activePopover.querySelectorAll<HTMLElement>('[role="radio"]')].find((el) =>
    el.textContent?.includes('暖珀微光'),
  )!;
  await click(amberRadio);
  expect(document.documentElement.dataset.palette).toBe('amber');
  expect(store.get(paletteAtom)).toBe('amber');
});

it('桌面侧边栏折叠时将 Logo 与展开按钮合二为一，保留焦点且支持 Cmd/Ctrl+B 与命令面板切换', async () => {
  const store = createStore();
  store.set(frontSidebarOpenAtom, true);
  app = await mount(<Host store={store} />);

  const sidebar = app.container.querySelector<HTMLElement>('#front-sidebar')!;
  expect(sidebar.dataset.state).toBe('expanded');

  // 展开态底部使用克制的单行工具栏，仅保留统一外观与主题菜单，不重复渲染独立明暗切换按钮
  expect(sidebar.querySelector('[aria-label="管理员登录"]')?.textContent?.trim()).toBe('登录');
  expect(sidebar.querySelector('[aria-label="外观与主题设置"]')).not.toBeNull();
  expect(sidebar.querySelector('[aria-label="切换暗色模式"]')).toBeNull();
  expect(sidebar.querySelector('[aria-label="切换亮色模式"]')).toBeNull();

  const toggle = app.container.querySelector<HTMLButtonElement>('[aria-label="收起侧边栏"]')!;
  toggle.focus();
  await click(toggle);

  expect(sidebar.dataset.state).toBe('collapsed');
  expect(localStorage.getItem(FRONT_SIDEBAR_STORAGE_KEY)).toBe('false');
  expect(app.container.querySelector('nav[data-collapsed="true"]')).not.toBeNull();
  // 折叠后不再保留独立的首页 Logo 链接，而是由合并按钮统一承载并保持焦点
  expect(sidebar.querySelector('[aria-label="书签柜首页"]')).toBeNull();
  const expandedToggle = app.container.querySelector<HTMLButtonElement>(
    '[aria-label="展开侧边栏"]',
  )!;
  expect(expandedToggle).toBe(toggle);
  expect(expandedToggle.querySelector('[data-testid="brand-icon"]')).not.toBeNull();
  expect(expandedToggle.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(expandedToggle);

  // 图标栏模式仍可点击一级分类切换范围
  await click(
    app.container.querySelector<HTMLButtonElement>(
      'nav[data-collapsed="true"] [aria-label="设计灵感"]',
    )!,
  );
  expect(route.search).toMatchObject({ category: 'design' });

  // Cmd/Ctrl + B 恢复展开
  await act(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true, cancelable: true }),
    );
  });
  expect(sidebar.dataset.state).toBe('expanded');
  expect(localStorage.getItem(FRONT_SIDEBAR_STORAGE_KEY)).toBe('true');

  // 命令面板内可直接收起侧边栏
  await act(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true }),
    );
  });
  const dialog = document.querySelector<HTMLElement>('[aria-label="全局命令面板"]')!;
  const cmdInput = dialog.querySelector<HTMLInputElement>('input')!;
  await fill(cmdInput, '收起侧边栏');
  await act(() => {
    cmdInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(sidebar.dataset.state).toBe('collapsed');
});

it('跨标签页 storage 事件同步侧边栏折叠状态与主题色，并安全过滤非法背景图 URL', async () => {
  vi.mocked(api.getPublicSettings).mockResolvedValue({
    searchEngines: [],
    defaultEngineId: 'google',
    backgroundImageUrl: 'javascript:alert(1)',
    backgroundImageEnabled: true,
  });
  const store = createStore();
  store.set(frontSidebarOpenAtom, true);
  store.set(paletteAtom, 'indigo');
  app = await mount(<Host store={store} />);

  // 非 HTTP(S) 背景图被安全拒绝
  expect(document.documentElement.classList.contains('has-background')).toBe(false);
  expect(document.documentElement.style.getPropertyValue('--bg-image')).toBe('');

  await act(() => {
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: FRONT_SIDEBAR_STORAGE_KEY,
        newValue: 'false',
      }),
    );
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: PALETTE_STORAGE_KEY,
        newValue: 'rose',
      }),
    );
  });
  expect(store.get(frontSidebarOpenAtom)).toBe(false);
  expect(app.container.querySelector<HTMLElement>('#front-sidebar')!.dataset.state).toBe(
    'collapsed',
  );
  expect(store.get(paletteAtom)).toBe('rose');
  expect(document.documentElement.dataset.palette).toBe('rose');

  await act(() => {
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: PALETTE_STORAGE_KEY,
        newValue: 'custom',
      }),
    );
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: CUSTOM_PALETTE_COLOR_STORAGE_KEY,
        newValue: '#16a34a',
      }),
    );
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: BG_BLUR_STORAGE_KEY,
        newValue: '24',
      }),
    );
  });
  expect(store.get(paletteAtom)).toBe('custom');
  expect(store.get(customPaletteColorAtom)).toBe('#16a34a');
  expect(store.get(bgBlurAtom)).toBe(24);
  expect(document.documentElement.style.getPropertyValue('--custom-primary')).toBe('#16a34a');
  expect(document.documentElement.style.getPropertyValue('--bg-blur')).toBe('24px');
});

it('前台外观浮层支持自定义配色预设色点与取色器切换并实时更新自定义变量', async () => {
  vi.useRealTimers();
  const store = createStore();
  app = await mount(<Host store={store} />);
  const trigger = app.container.querySelector<HTMLButtonElement>('[aria-label="外观与主题设置"]')!;
  await click(trigger);
  const swatchBtn = document.querySelector<HTMLButtonElement>(
    '[aria-label="选择自定义色 #7c3aed"]',
  )!;
  await click(swatchBtn);
  expect(store.get(paletteAtom)).toBe('custom');
  expect(store.get(customPaletteColorAtom)).toBe('#7c3aed');
  expect(document.documentElement.dataset.palette).toBe('custom');
  expect(document.documentElement.style.getPropertyValue('--custom-primary')).toBe('#7c3aed');
});

it('图标视图下访客方格仅保留图标与私有标识且支持聚焦 Tooltip，Esc 可关闭', async () => {
  vi.useRealTimers();
  auth.authed = false;
  const store = createStore();
  store.set(viewDensityAtom, 'compact');
  app = await mount(<Host store={store} />);

  const cards = [...app.container.querySelectorAll<HTMLElement>('li[data-density="compact"]')];
  expect(cards).toHaveLength(2);
  for (const card of cards) {
    expect(card.querySelector('button')).toBeNull();
    expect(card.textContent).not.toContain('边缘计算与 Workers 官方文档');
    expect(card.textContent).not.toContain('Workers');
    expect(card.textContent).not.toContain('开发文档');
  }

  const publicLink = cards[0].querySelector<HTMLAnchorElement>('a')!;
  expect(publicLink.getAttribute('aria-label')).toBe('打开 Cloudflare Docs');
  expect(publicLink.getAttribute('title')).toBeNull();

  const privateLink = cards[1].querySelector<HTMLAnchorElement>('a')!;
  expect(privateLink.getAttribute('aria-label')).toBe('打开 内部控制台（私有）');
  expect(privateLink.getAttribute('title')).toBeNull();

  await act(async () => {
    privateLink.focus();
  });
  const tooltip = document.querySelector<HTMLElement>('[role="tooltip"]')!;
  expect(tooltip).not.toBeNull();
  expect(privateLink.getAttribute('aria-describedby')).toBe(tooltip.id);
  expect(tooltip.textContent).toContain('内部控制台');
  expect(tooltip.textContent).toContain('私有');
  expect(tooltip.textContent).toContain('边缘计算与 Workers 官方文档');

  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(document.querySelector('[role="tooltip"]')).toBeNull();
  expect(privateLink.getAttribute('aria-describedby')).toBeNull();
});

it('管理员在图标视图下保留方格菜单，进入排序模式临时展示标题与排序控制', async () => {
  vi.useRealTimers();
  auth.authed = true;
  const store = createStore();
  store.set(viewDensityAtom, 'compact');
  app = await mount(<Host store={store} />);

  const section = app.container.querySelector<HTMLElement>('#section-category-common-direct')!;
  const moreBtn = section.querySelector<HTMLButtonElement>(
    '[aria-label="更多操作：Cloudflare Docs"]',
  )!;
  expect(moreBtn).not.toBeNull();
  await click(moreBtn);
  expect(
    [...document.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent?.trim()),
  ).toEqual(['复制到分类', '编辑书签', '移入回收站']);

  await click(moreBtn);
  await click(buttonWithText(section, '排序'));
  expect(section.querySelector('[aria-label="更多操作：Cloudflare Docs"]')).toBeNull();
  expect(section.querySelector('[aria-label="调整顺序：Cloudflare Docs"]')).not.toBeNull();
  expect(section.querySelector('[aria-label="前移：内部控制台"]')).not.toBeNull();
  expect(section.querySelector('li a')?.textContent).toContain('Cloudflare Docs');

  await click(buttonWithText(section, '完成排序'));
  expect(section.querySelector('[aria-label="调整顺序：Cloudflare Docs"]')).toBeNull();
  expect(section.querySelector('[aria-label="更多操作：Cloudflare Docs"]')).not.toBeNull();
});

it('命令面板支持检索「图标视图」及旧别名「紧凑」切换至图标视图', async () => {
  vi.useRealTimers();
  const store = createStore();
  store.set(viewDensityAtom, 'comfortable');
  app = await mount(<Host store={store} />);

  await act(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true, cancelable: true }),
    );
  });
  await act(() => vi.dynamicImportSettled());
  const dialog = document.querySelector<HTMLElement>('[aria-label="全局命令面板"]')!;
  const input = dialog.querySelector<HTMLInputElement>('input')!;
  await fill(input, '图标视图');
  const iconOption = [...dialog.querySelectorAll<HTMLElement>('[role="option"]')].find((el) =>
    el.textContent?.includes('切换为图标视图'),
  )!;
  expect(iconOption).not.toBeNull();
  await click(iconOption);
  expect(store.get(viewDensityAtom)).toBe('compact');

  store.set(viewDensityAtom, 'comfortable');
  await act(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }),
    );
  });
  const dialog2 = document.querySelector<HTMLElement>('[aria-label="全局命令面板"]')!;
  const input2 = dialog2.querySelector<HTMLInputElement>('input')!;
  await fill(input2, '紧凑');
  const aliasOption = [...dialog2.querySelectorAll<HTMLElement>('[role="option"]')].find((el) =>
    el.textContent?.includes('切换为图标视图'),
  )!;
  expect(aliasOption).not.toBeNull();
  await click(aliasOption);
  expect(store.get(viewDensityAtom)).toBe('compact');
});

it('壁纸激活状态下仅顶栏与侧栏保留磨砂模糊，主工作区静态大卡片与分类分组容器不叠加二次 backdrop-filter', async () => {
  const store = createStore();
  app = await mount(<Host store={store} />);
  expect(document.documentElement.classList.contains('has-background')).toBe(true);

  const header = app.container.querySelector<HTMLElement>('header')!;
  const sidebar = app.container.querySelector<HTMLElement>('#front-sidebar')!;
  const searchPanel = app.container.querySelector<HTMLElement>('search')!;
  const groupSection = app.container.querySelector<HTMLElement>('#section-category-common')!;

  expect(header.classList.contains('glass-surface')).toBe(true);
  expect(sidebar.classList.contains('glass-surface')).toBe(true);
  expect(searchPanel.classList.contains('glass-surface')).toBe(false);
  expect(groupSection.classList.contains('glass-surface')).toBe(false);
});

it('视图密度、搜索模式与主题切换完成后键盘焦点稳定保留在有效触发控件或主内容锚点', async () => {
  vi.useRealTimers();
  const startViewTransition = vi.fn((arg: { update: () => void; types?: string[] }) => {
    arg.update();
    return { finished: Promise.resolve() };
  });
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: startViewTransition,
  });

  try {
    const store = createStore();
    store.set(viewDensityAtom, 'comfortable');
    app = await mount(<Host store={store} />);

    // 卡片/图标视图密度切换：触发原生 fade 类型且保留有效焦点
    const compactBtn = app.container.querySelector<HTMLButtonElement>('[aria-label="图标视图"]')!;
    compactBtn.focus();
    await click(compactBtn);
    expect(store.get(viewDensityAtom)).toBe('compact');
    expect(document.activeElement).toBe(compactBtn);
    expect(startViewTransition.mock.calls.at(-1)?.[0]).toMatchObject({ types: ['fade'] });

    // 搜索模式切换：焦点保留在触发按钮（不丢失到 body）
    const webModeBtn = buttonWithText(app.container, '网页');
    webModeBtn.focus();
    await click(webModeBtn);
    expect(route.search.mode).toBe('web');
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).not.toBeNull();

    // 明暗主题切换：触发原生 ripple 类型且不挂根元素 data-vt-kind，焦点停留在有效控件上
    const trigger = app.container.querySelector<HTMLButtonElement>(
      '[aria-label="外观与主题设置"]',
    )!;
    await click(trigger);
    const popover = document.querySelector<HTMLElement>(
      '[data-slot="popover-content"][aria-label="外观与主题设置"]',
    )!;
    const darkRadio = [...popover.querySelectorAll<HTMLElement>('[role="radio"]')].find((el) =>
      el.textContent?.includes('暗色'),
    )!;
    darkRadio.focus();
    await click(darkRadio);
    expect(store.get(themeAtom)).toBe('dark');
    expect(document.documentElement.dataset.vtKind).toBeUndefined();
    expect(startViewTransition.mock.calls.at(-1)?.[0]).toMatchObject({ types: ['ripple'] });
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).not.toBeNull();
  } finally {
    delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
  }
});

it('冷启动预取快照首次挂载后直接命中分类、标签与书签流缓存，超百条分组自动续拉并即刻销毁快照', async () => {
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

  app = await mount(<Host store={store} />);

  // 分类、标签与已完整预取的 docs 分组均不重复请求，仅对带 nextCursor 的 common 分组续拉第 2 页
  expect(api.getCategories).not.toHaveBeenCalled();
  expect(api.getTags).not.toHaveBeenCalled();
  expect(api.getBookmarks).toHaveBeenCalledTimes(1);
  expect(api.getBookmarks).toHaveBeenCalledWith(
    expect.objectContaining({ category: 'common', categoryOnly: true, cursor: 'page-2' }),
    expect.any(AbortSignal),
  );
  expect(app.container.textContent).toContain('Cloudflare Docs');
  expect(app.container.textContent).toContain('内部控制台');

  // 首次挂载提交完成后冷启动快照即被同步销毁，无需等待固定延时定时器
  expect(readBootstrapSnapshot(store, false)).toBeNull();
});
