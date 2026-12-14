import type { ReactNode } from 'react';

import type { NavigationSearch } from '@/features/navigation/search';
// @vitest-environment jsdom
import type { Bookmark, Category, CategorySystemKey } from '@shared/api/types';

import { Provider, createStore } from 'jotai';
import { act, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { Toaster } from '@/components/ui/toast';
import { NavigationPage } from '@/features/navigation/NavigationPage';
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
vi.mock('@/features/layout/BrandIcon', () => ({ BrandIcon: () => null }));
vi.mock('@/api/client', () => ({
  api: {
    getBookmarks: vi.fn(),
    searchBookmarks: vi.fn(),
    getCategories: vi.fn(),
    getTags: vi.fn(),
    getPublicSettings: vi.fn(),
    getSettings: vi.fn(),
    createBookmark: vi.fn(),
    getFavicon: vi.fn(),
    updateBookmark: vi.fn(),
    copyBookmark: vi.fn(),
    reorderBookmarks: vi.fn(),
  },
  ApiError: class extends Error {},
}));

let app: Awaited<ReturnType<typeof mount>>;
const item = (id: number, title = `网站${id}`) =>
  ({
    id,
    title,
    url: `https://site${id}.com`,
    description: '一个实用网站',
    iconUrl: null,
    sortOrder: id,
    createdAt: `2026-01-0${Math.min(id, 9)}T00:00:00.000Z`,
  }) as Bookmark;
const category = (
  id: number,
  slug: string,
  parentId: number | null = null,
  systemKey: CategorySystemKey | null = null,
) => ({ id, slug, name: slug, parentId, systemKey, sortOrder: id, bookmarkCount: 1 }) as Category;

function Host({ initial = {} }: { initial?: NavigationSearch }) {
  const [store] = useState(createStore);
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
  route.nextKey = 0;
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true });
  auth.authed = false;
  vi.stubGlobal('IntersectionObserver', undefined);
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
    { ...category(10, 'common', null, 'common'), name: '常用', icon: 'Star', sortOrder: 0 },
    category(1, '工具'),
    category(2, '开发', 1),
    category(3, '阅读'),
    category(4, '前端', 1),
    category(5, 'React', 1),
    category(6, '博客', 3),
  ]);
  vi.mocked(api.getTags).mockResolvedValue([
    { id: 1, name: 'React', slug: 'react', bookmarkCount: 1 },
  ]);
  vi.mocked(api.getPublicSettings).mockResolvedValue({
    searchEngines: [],
    defaultEngineId: 'google',
    backgroundImageUrl: '',
    backgroundImageEnabled: false,
  });
  vi.mocked(api.getSettings).mockResolvedValue({
    searchEngines: [],
    defaultEngineId: 'google',
    faviconProxyEnabled: false,
    faviconProxyUrl: '',
    backgroundImageUrl: '',
    backgroundImageEnabled: false,
    defaultCategoryVisibility: 'public',
    defaultBookmarkVisibility: 'public',
  });
  vi.mocked(api.getFavicon).mockResolvedValue({ url: '', iconUrl: '', source: 'none' });
  vi.mocked(api.getBookmarks).mockImplementation(async (options) => ({
    items:
      options?.category === 'uncategorized'
        ? []
        : [
            item(
              { common: 1, 工具: 2, 阅读: 3, 开发: 12, 前端: 14, React: 15, 博客: 16 }[
                options?.category ?? ''
              ] ?? 2,
            ),
          ],
    nextCursor: null,
  }));
  vi.mocked(api.searchBookmarks).mockResolvedValue({ items: [item(4)], nextCursor: null });
});
afterEach(async () => {
  await app?.cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
async function settle() {
  await act(() => vi.advanceTimersByTimeAsync(251));
}
async function submit() {
  await act(() =>
    app.container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })),
  );
}

it('默认只展示内置常用，一级下所有二级同时平铺，其他一级不取数', async () => {
  app = await mount(<Host />);
  expect(api.getBookmarks).toHaveBeenCalledTimes(1);
  expect(api.getBookmarks).toHaveBeenCalledWith(
    expect.objectContaining({ category: 'common', categoryOnly: true }),
    expect.any(AbortSignal),
  );
  expect(app.container.querySelector('#section-category-common')?.textContent).toContain('网站1');
  const nav = app.container.querySelector('[aria-label="分类导航"]') as HTMLElement;
  await click(buttonWithText(nav, '工具'));
  const tools = app.container.querySelector('#section-category-工具') as HTMLElement;
  expect([...tools.querySelectorAll('h3')].map((node) => node.textContent)).toEqual([
    '直属书签',
    '开发',
    '前端',
    'React',
  ]);
  expect(tools.textContent).toContain('网站12');
  expect(tools.textContent).toContain('网站14');
  expect(tools.textContent).toContain('网站15');
  expect(tools.querySelector('button')).toBeNull();
  expect(app.container.querySelector('#section-category-common')).toBeNull();
  expect(app.container.querySelector('#section-category-阅读')).toBeNull();
  expect(
    vi
      .mocked(api.getBookmarks)
      .mock.calls.slice(1)
      .map(([options]) => [options?.category, options?.categoryOnly]),
  ).toEqual([
    ['工具', true],
    ['开发', true],
    ['前端', true],
    ['React', true],
  ]);
});

it('复制到常用刷新分类数据，点击内置常用保留干净根路由并展示最新列表', async () => {
  vi.useRealTimers();
  auth.authed = true;
  const bookmark = item(2);
  vi.mocked(api.copyBookmark).mockResolvedValue({
    ...bookmark,
    id: 99,
    categoryId: 10,
    categorySlug: 'common',
    categoryName: '常用',
  });
  app = await mount(<Host initial={{ category: '工具' }} />);
  await click(app.container.querySelector('[aria-label="更多操作：网站2"]')!);
  const copyMenuItem = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (node) => node.textContent?.trim() === '复制到分类',
  )!;
  await click(copyMenuItem);
  await click(buttonWithText(document.body, '复制到「常用」'));
  expect(api.copyBookmark).toHaveBeenCalledWith(2, 10);
  expect(api.getCategories).toHaveBeenCalledTimes(2);
  expect(api.getTags).toHaveBeenCalledTimes(2);
  await click(
    buttonWithText(app.container.querySelector('[aria-label="分类导航"]') as HTMLElement, '常用'),
  );
  expect(route.search.category).toBeUndefined();
  expect(api.getBookmarks).toHaveBeenLastCalledWith(
    expect.objectContaining({ category: 'common', categoryOnly: true }),
    expect.any(AbortSignal),
  );
});

it('设置首载失败提供原地重试，恢复时保留搜索输入与已加载书签', async () => {
  vi.mocked(api.getPublicSettings).mockRejectedValueOnce(new Error('网络中断'));
  app = await mount(<Host initial={{ mode: 'web' }} />);
  expect(app.container.querySelector('[role="alert"]')?.textContent).toContain(
    '设置加载失败：网络中断',
  );
  const input = app.container.querySelector('input')!;
  await fill(input, 'example.com');
  const section = app.container.querySelector('#section-category-common');
  let resolve!: (value: Awaited<ReturnType<typeof api.getPublicSettings>>) => void;
  vi.mocked(api.getPublicSettings).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  await click(buttonWithText(app.container, '重试设置'));
  expect(app.container.textContent).toContain('正在加载设置…');
  expect(api.getPublicSettings).toHaveBeenCalledTimes(2);
  await act(() =>
    resolve({
      searchEngines: [
        { id: 'custom', name: '自定搜索', url: 'https://example.com/?q={query}', builtin: false },
      ],
      defaultEngineId: 'custom',
      backgroundImageUrl: '',
      backgroundImageEnabled: false,
    }),
  );
  expect(app.container.querySelector('[role="alert"]')).toBeNull();
  expect(app.container.querySelector('#search-engine')?.textContent).toContain('自定搜索');
  expect(app.container.querySelector('input')).toBe(input);
  expect(input.value).toBe('example.com');
  expect(app.container.querySelector('#section-category-common')).toBe(section);
  expect(section?.textContent).toContain('网站1');
});

it('站内查询网址不打开网页；网页模式保留输入且不请求站内搜索', async () => {
  app = await mount(<Host />);
  await fill(app.container.querySelector('input')!, 'example.com');
  await settle();
  await submit();
  expect(window.open).not.toHaveBeenCalled();
  const count = vi.mocked(api.searchBookmarks).mock.calls.length;
  await click(buttonWithText(app.container, '网页'));
  await settle();
  expect(app.container.querySelector('input')!.value).toBe('example.com');
  await submit();
  expect(window.open).toHaveBeenCalledWith('https://example.com', '_blank', 'noopener,noreferrer');
  expect(api.searchBookmarks).toHaveBeenCalledTimes(count);
  expect(localStorage.getItem('nav-search-mode')).toBe('web');
});

it('搜索与清空保留分类节点和已加载内容，不重复请求常用', async () => {
  app = await mount(<Host />);
  expect(app.container.querySelector('#section-category-common')?.textContent).toContain('网站1');
  const nav = app.container.querySelector('[aria-label="分类导航"]')!;
  const count = vi.mocked(api.getBookmarks).mock.calls.length;
  await fill(app.container.querySelector('input')!, 'React');
  await settle();
  expect(app.container.querySelector('[aria-label="站内搜索结果"]')).not.toBeNull();
  await click(app.container.querySelector('[aria-label="清除搜索"]')!);
  await settle();
  expect(app.container.querySelector('[aria-label="分类导航"]')).toBe(nav);
  expect(app.container.querySelector('#section-category-common')?.textContent).toContain('网站1');
  expect(api.getBookmarks).toHaveBeenCalledTimes(count);
});

it('显式站内模式优先于浏览器记忆，标签与关键词组合查询', async () => {
  localStorage.setItem('nav-search-mode', 'web');
  app = await mount(<Host initial={{ mode: 'site', q: 'React', tag: 'react' }} />);
  expect(api.searchBookmarks).toHaveBeenCalledWith(
    'React',
    expect.objectContaining({ tag: 'react' }),
    expect.any(AbortSignal),
  );
  expect(buttonWithText(app.container, '站内').getAttribute('aria-pressed')).toBe('true');
});

it('直出快捷标签栏与原地展开全部标签托盘可切换标签、无标签和全部，并保留关键词', async () => {
  vi.useRealTimers();
  vi.mocked(api.getTags).mockResolvedValue([
    { id: 1, name: 'React', slug: 'react', bookmarkCount: 5 },
    { id: 2, name: 'LongTail', slug: 'longtail', bookmarkCount: 0 },
  ]);
  app = await mount(<Host initial={{ mode: 'site', q: 'React' }} />);
  const toolbar = app.container.querySelector('[role="toolbar"][aria-label="快捷标签筛选"]')!;
  expect(toolbar).not.toBeNull();
  expect(app.container.querySelector('[aria-label="标签筛选"]')).toBeNull();

  // 直接点击快捷栏「无标签」胶囊
  await click(buttonWithText(toolbar as HTMLElement, '无标签'));
  expect(route.search).toMatchObject({ q: 'React', untagged: true });
  expect(route.search.tag).toBeUndefined();

  // 展开「全部标签」原地托盘并选中长尾标签，选中后保持托盘展开
  await click(
    [...app.container.querySelectorAll<HTMLButtonElement>('search button[aria-expanded]')].find(
      (btn) => btn.textContent?.includes('全部标签'),
    )!,
  );
  const tray = app.container.querySelector<HTMLElement>('[role="region"][aria-label="全部标签"]')!;
  await click(
    [...tray.querySelectorAll<HTMLButtonElement>('button')].find((btn) =>
      btn.textContent?.includes('LongTail'),
    )!,
  );
  expect(route.search).toMatchObject({ q: 'React', tag: 'longtail' });
  expect(route.search.untagged).toBeUndefined();
  expect(app.container.querySelector('[role="region"][aria-label="全部标签"]')).not.toBeNull();

  // 点击快捷栏「全部」恢复全部标签并保留关键词
  await click(buttonWithText(toolbar as HTMLElement, '全部'));
  expect(route.search.q).toBe('React');
  expect(route.search.tag).toBeUndefined();
  expect(route.search.untagged).toBeUndefined();
});

it('结果区展示独立筛选条件芯片，可分别移除分类范围、关键词或标签', async () => {
  app = await mount(
    <Host initial={{ mode: 'site', category: '工具', q: 'React', tag: 'react' }} />,
  );
  const group = app.container.querySelector('[role="group"][aria-label="当前筛选条件"]')!;
  expect(group).not.toBeNull();
  expect(group.textContent).toContain('范围：工具');
  expect(group.textContent).toContain('关键词：React');
  expect(group.textContent).toContain('React');

  // 仅移除分类范围 -> 保留关键词与标签搜全库
  await click(group.querySelector<HTMLElement>('[aria-label="在全部书签中搜索"]')!);
  expect(route.search).toMatchObject({ q: 'React', tag: 'react' });
  expect(route.search.category).toBeUndefined();

  // 仅移除标签筛选 -> 保留关键词
  await click(group.querySelector<HTMLElement>('[aria-label="移除标签筛选：React"]')!);
  expect(route.search).toMatchObject({ q: 'React' });
  expect(route.search.tag).toBeUndefined();

  // 重新带上标签后仅移除关键词 -> 保留标签继续筛选
  await act(() => route.setSearch({ mode: 'site', q: 'React', tag: 'react' }));
  await click(app.container.querySelector<HTMLElement>('[aria-label="移除关键词筛选"]')!);
  expect(route.search).toMatchObject({ tag: 'react' });
  expect(route.search.q).toBeUndefined();
});

it('网页 bang 正常打开引擎，只有前缀时禁用提交；输入法确认不触发搜索', async () => {
  app = await mount(<Host initial={{ mode: 'web' }} />);
  await fill(app.container.querySelector('input')!, '!g React');
  await settle();
  await submit();
  expect(window.open).toHaveBeenLastCalledWith(
    'https://www.google.com/search?q=React',
    '_blank',
    'noopener,noreferrer',
  );
  await fill(app.container.querySelector('input')!, '!g');
  await settle();
  expect(app.container.querySelector<HTMLButtonElement>('[aria-label="搜索网页"]')!.disabled).toBe(
    true,
  );
  const event = new KeyboardEvent('keydown', {
    key: 'Enter',
    isComposing: true,
    bubbles: true,
    cancelable: true,
  });
  await act(() => app.container.querySelector('input')!.dispatchEvent(event));
  expect(event.defaultPrevented).toBe(true);
  expect(api.searchBookmarks).not.toHaveBeenCalled();
});

it('退出身份后卸载私有数据与缓存，取消旧请求', async () => {
  auth.authed = true;
  vi.mocked(api.getBookmarks).mockResolvedValue({ items: [item(8, '私有网站')], nextCursor: null });
  app = await mount(<Host initial={{ category: '开发' }} />);
  expect(app.container.textContent).toContain('私有网站');
  const signals = vi.mocked(api.getBookmarks).mock.calls.map((call) => call[1]!);
  auth.authed = false;
  vi.mocked(api.getBookmarks).mockResolvedValue({ items: [item(9, '公开网站')], nextCursor: null });
  await act(() => route.setSearch({ mode: 'site', category: '开发' }));
  expect(app.container.textContent).not.toContain('私有网站');
  expect(signals.every((signal) => signal.aborted)).toBe(true);
  expect(app.container.textContent).toContain('公开网站');
});

it('只请求选中的分类，失败可原地重试，其他分类仍可切换', async () => {
  app = await mount(<Host />);
  expect(api.getBookmarks).toHaveBeenCalledTimes(1);
  const nav = app.container.querySelector('[aria-label="分类导航"]') as HTMLElement;
  vi.mocked(api.getBookmarks).mockRejectedValueOnce(new Error('工具加载失败'));
  await click(buttonWithText(nav, '工具'));
  expect(app.container.querySelector('[role="alert"]')?.textContent).toContain('工具加载失败');
  await click(buttonWithText(nav, '阅读'));
  expect(app.container.querySelector('#section-category-阅读')?.textContent).toContain('网站3');
  await click(buttonWithText(nav, '工具'));
  await click(buttonWithText(app.container, '重试'));
  expect(app.container.querySelector('#section-category-工具')?.textContent).toContain('网站2');
});

it('清除搜索恢复原浏览位置，不重新定位已选择分类', async () => {
  Object.defineProperty(window, 'scrollY', { value: 680, configurable: true });
  app = await mount(<Host initial={{ mode: 'site', category: '工具' }} />);
  const scrollCount = vi.mocked(Element.prototype.scrollIntoView).mock.calls.length;
  await fill(app.container.querySelector('input')!, 'React');
  await settle();
  await click(app.container.querySelector('[aria-label="清除搜索"]')!);
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 680, behavior: 'instant' });
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(scrollCount);
});

it('返回无显式模式的首页继续沿用最后选择；输入法组合期间不发起查询', async () => {
  app = await mount(<Host />);
  await click(buttonWithText(app.container, '网页'));
  await act(() => route.setSearch({}));
  expect(buttonWithText(app.container, '网页').getAttribute('aria-pressed')).toBe('true');
  await click(buttonWithText(app.container, '站内'));
  const input = app.container.querySelector('input')!;
  await act(() => input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
  await fill(input, '开发');
  await settle();
  expect(api.searchBookmarks).not.toHaveBeenCalled();
  await act(() => input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true })));
  await settle();
  expect(api.searchBookmarks).toHaveBeenCalledWith(
    '开发',
    expect.any(Object),
    expect.any(AbortSignal),
  );
});

it('二级深链接展示全部同级分组，侧栏高亮所属一级', async () => {
  app = await mount(<Host initial={{ category: '开发' }} />);
  const tools = app.container.querySelector('#section-category-工具') as HTMLElement;
  expect(tools.querySelector('[aria-current="location"] h3')?.textContent).toBe('开发');
  expect(tools.querySelectorAll('h3')).toHaveLength(4);
  expect(tools.querySelector('button')).toBeNull();
  expect(
    buttonWithText(
      app.container.querySelector('[aria-label="分类导航"]') as HTMLElement,
      '工具',
    ).getAttribute('aria-current'),
  ).toBe('location');
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledOnce();
});

it('一级点击保留关键词标签，聚合搜索后清除恢复所有分类分组', async () => {
  app = await mount(
    <Host initial={{ category: '开发', q: 'React', tag: 'react', mode: 'site' }} />,
  );
  expect(api.searchBookmarks).toHaveBeenLastCalledWith(
    'React',
    expect.objectContaining({ category: '开发', tag: 'react' }),
    expect.any(AbortSignal),
  );
  await click(
    buttonWithText(app.container.querySelector('[aria-label="分类导航"]') as HTMLElement, '工具'),
  );
  expect(route.search).toMatchObject({ category: '工具', q: 'React', tag: 'react' });
  expect(api.searchBookmarks).toHaveBeenLastCalledWith(
    'React',
    expect.objectContaining({ category: '工具', tag: 'react' }),
    expect.any(AbortSignal),
  );
  await click(buttonWithText(app.container, '清除搜索与筛选'));
  expect(route.search.category).toBe('工具');
  expect(route.search.q).toBeUndefined();
  expect(route.search.tag).toBeUndefined();
  expect(app.container.querySelectorAll('#section-category-工具 h3')).toHaveLength(4);
});

it('二级深链接重新挂载仍定位对应分组，不读取其他一级', async () => {
  app = await mount(<Host initial={{ category: 'React' }} />);
  expect(
    app.container.querySelector('#section-category-React[aria-current="location"] h3')?.textContent,
  ).toBe('React');
  expect(api.getBookmarks).toHaveBeenCalledTimes(4);
  expect(app.container.querySelector('#section-category-阅读')).toBeNull();
  await app.cleanup();
  app = await mount(<Host initial={{ category: 'React' }} />);
  expect(
    app.container.querySelector('#section-category-React[aria-current="location"] h3')?.textContent,
  ).toBe('React');
});

it('后退前进恢复当前分类、筛选与滚动，不重新请求已缓存内容', async () => {
  app = await mount(<Host initial={{ category: '开发' }} />);
  const earlier = { search: route.search, key: route.key };
  Object.defineProperty(window, 'scrollY', { value: 640, configurable: true });
  window.dispatchEvent(new Event('scroll'));
  await click(
    buttonWithText(app.container.querySelector('[aria-label="分类导航"]') as HTMLElement, '阅读'),
  );
  const later = { search: route.search, key: route.key };
  Object.defineProperty(window, 'scrollY', { value: 1250, configurable: true });
  window.dispatchEvent(new Event('scroll'));
  const count = vi.mocked(api.getBookmarks).mock.calls.length;
  await act(() => route.setSearch(earlier.search, earlier.key));
  expect(
    app.container.querySelector('#section-category-开发[aria-current="location"] h3')?.textContent,
  ).toBe('开发');
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 640, behavior: 'instant' });
  Object.defineProperty(window, 'scrollY', { value: 640, configurable: true });
  await act(() => route.setSearch(later.search, later.key));
  expect(app.container.querySelector('#section-category-阅读')).not.toBeNull();
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 1250, behavior: 'instant' });
  expect(api.getBookmarks).toHaveBeenCalledTimes(count);
});

it('切换分类采用服务端最新记录，不被本页旧覆盖遮蔽', async () => {
  vi.mocked(api.getBookmarks).mockResolvedValue({
    items: [item(2, '服务端新版')],
    nextCursor: null,
  });
  app = await mount(<Host initial={{ category: '工具' }} />);
  await click(
    buttonWithText(app.container.querySelector('[aria-label="分类导航"]') as HTMLElement, '阅读'),
  );
  const nextSection = app.container.querySelector('#section-category-阅读')!;
  expect(nextSection.textContent).toContain('服务端新版');
});

it('常用中搜索明确显示全库，清空回常用，未知分类回默认并提示', async () => {
  app = await mount(<Host initial={{ q: 'React', mode: 'site' }} />);
  expect(app.container.querySelector('h2')?.textContent).toBe('全部书签');
  expect(api.searchBookmarks).toHaveBeenLastCalledWith(
    'React',
    expect.objectContaining({ category: undefined }),
    expect.any(AbortSignal),
  );
  await click(buttonWithText(app.container, '清除搜索与筛选'));
  expect(app.container.querySelector('h2')?.textContent).toBe('常用');
  await act(() => route.setSearch({ category: 'missing' }));
  expect(route.search.category).toBeUndefined();
  expect(app.container.textContent).toContain('分类不存在或无权访问');
});

it('搜索去抖等待期间切换分类仍保留输入，并在新分类内查询', async () => {
  app = await mount(<Host />);
  await fill(app.container.querySelector('input')!, '云服务');
  await click(
    buttonWithText(app.container.querySelector('[aria-label="分类导航"]') as HTMLElement, '工具'),
  );
  expect(route.search).toMatchObject({ category: '工具', q: '云服务' });
  expect(app.container.querySelector('input')?.value).toBe('云服务');
  expect(api.searchBookmarks).toHaveBeenLastCalledWith(
    '云服务',
    expect.objectContaining({ category: '工具' }),
    expect.any(AbortSignal),
  );
});

it('默认首页等待分类解析后加载内置常用，无可见分类时优雅降级未分类', async () => {
  let finish!: (value: Category[]) => void;
  vi.mocked(api.getCategories).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  app = await mount(<Host />);
  expect(api.getBookmarks).not.toHaveBeenCalled();
  await act(() => finish([]));
  expect(api.getBookmarks).toHaveBeenCalledOnce();
  expect(api.getBookmarks).toHaveBeenLastCalledWith(
    expect.objectContaining({ category: 'uncategorized' }),
    expect.any(AbortSignal),
  );
  expect(app.container.querySelector('#section-uncategorized h2')?.textContent).toBe('未分类');
});

it('选择分类立即全量拉取全部分组，单组续拉失败保留已加载项并支持独立重试', async () => {
  let fail = true;
  vi.mocked(api.getBookmarks).mockImplementation(async (options) => {
    if (options?.category === '工具' || options?.category === '前端')
      return { items: [], nextCursor: null };
    if (options?.category === '开发') {
      if (options.cursor && fail) {
        fail = false;
        throw new Error('开发续拉失败');
      }
      return {
        items: options.cursor ? [item(22)] : [item(12)],
        nextCursor: options.cursor ? null : 'dev-next',
      };
    }
    return { items: [item(15)], nextCursor: null };
  });
  app = await mount(<Host initial={{ category: '工具' }} />);
  expect(app.container.querySelector('#section-category-工具-direct')).toBeNull();
  expect(app.container.querySelector('#section-category-前端')?.textContent).toContain(
    '这个分类还没有网站',
  );
  expect(app.container.textContent).not.toContain('展开更多');
  const dev = app.container.querySelector('#section-category-开发') as HTMLElement;
  expect(dev.textContent).toContain('开发续拉失败');
  expect(dev.textContent).toContain('网站12');
  expect(app.container.querySelector('#section-category-React')?.textContent).toContain('网站15');
  expect(api.getBookmarks).toHaveBeenCalledWith(
    expect.objectContaining({
      category: '开发',
      categoryOnly: true,
      cursor: 'dev-next',
      limit: 100,
    }),
    expect.any(AbortSignal),
  );
  await click(buttonWithText(dev, '重试'));
  expect(dev.textContent).toContain('网站22');
  expect(api.getBookmarks).toHaveBeenLastCalledWith(
    expect.objectContaining({
      category: '开发',
      categoryOnly: true,
      cursor: 'dev-next',
      limit: 100,
    }),
    expect.any(AbortSignal),
  );
  const nav = app.container.querySelector('[aria-label="分类导航"]') as HTMLElement;
  await click(buttonWithText(nav, '阅读'));
  const count = vi.mocked(api.getBookmarks).mock.calls.length;
  await click(buttonWithText(nav, '工具'));
  expect(app.container.querySelector('#section-category-开发')?.textContent).toContain('网站22');
  expect(api.getBookmarks).toHaveBeenCalledTimes(count);
});

it('快速切换一级取消全部分组请求，迟到响应不进入新内容或缓存', async () => {
  const pending: (() => void)[] = [];
  vi.mocked(api.getBookmarks).mockImplementation((options) => {
    if (['工具', '开发', '前端', 'React'].includes(options?.category ?? '')) {
      return new Promise((resolve) =>
        pending.push(() => resolve({ items: [item(99, '迟到旧内容')], nextCursor: null })),
      );
    }
    return Promise.resolve({ items: [item(3)], nextCursor: null });
  });
  app = await mount(<Host initial={{ category: '工具' }} />);
  const old = vi.mocked(api.getBookmarks).mock.calls.map((call) => call[1]!);
  await click(
    buttonWithText(app.container.querySelector('[aria-label="分类导航"]') as HTMLElement, '阅读'),
  );
  expect(old).toHaveLength(4);
  expect(old.every((signal) => signal.aborted)).toBe(true);
  await act(() => pending.forEach((resolve) => resolve()));
  expect(app.container.textContent).not.toContain('迟到旧内容');
  expect(app.container.querySelector('#section-category-阅读')?.textContent).toContain('网站3');
  await click(
    buttonWithText(app.container.querySelector('[aria-label="分类导航"]') as HTMLElement, '工具'),
  );
  expect(api.getBookmarks).toHaveBeenCalledTimes(10);
  expect(app.container.textContent).not.toContain('迟到旧内容');
});

it('登录后可在分类内开启排序模式、前移/后移、一键按名称排序及失败回滚，未登录不渲染排序控件', async () => {
  vi.useRealTimers();
  vi.mocked(api.getBookmarks).mockImplementation(async (options) => {
    if (options?.category === '工具') {
      return {
        items: [item(1, 'Zeta'), item(2, 'Alpha')],
        nextCursor: null,
      };
    }
    return { items: [item(12)], nextCursor: null };
  });

  // 未登录时不显示任何排序按钮或手柄
  auth.authed = false;
  app = await mount(<Host initial={{ category: '工具' }} />);
  const toolsGuest = app.container.querySelector('#section-category-工具-direct') as HTMLElement;
  expect(toolsGuest.querySelector('button')).toBeNull();
  await app.cleanup();

  // 登录后可进入排序模式并持久化
  auth.authed = true;
  vi.mocked(api.reorderBookmarks).mockResolvedValue(undefined);
  app = await mount(<Host initial={{ category: '工具' }} />);
  const toolsAdmin = app.container.querySelector('#section-category-工具-direct') as HTMLElement;
  expect(toolsAdmin.querySelector('[aria-label="调整顺序：Zeta"]')).toBeNull();
  expect(toolsAdmin.querySelector('[aria-label="更多操作：Zeta"]')).not.toBeNull();

  await click(buttonWithText(toolsAdmin, '排序'));
  expect(toolsAdmin.querySelector('[aria-label="调整顺序：Zeta"]')).not.toBeNull();
  expect(toolsAdmin.querySelector('[aria-label="更多操作：Zeta"]')).toBeNull();
  await click(toolsAdmin.querySelector<HTMLElement>('[aria-label="前移：Alpha"]')!);
  expect(api.reorderBookmarks).toHaveBeenCalledWith([2, 1]);
  expect([...toolsAdmin.querySelectorAll('li a')].map((a) => a.textContent)).toEqual([
    expect.stringContaining('Alpha'),
    expect.stringContaining('Zeta'),
  ]);

  // 失败时回滚顺序并提示错误
  vi.mocked(api.reorderBookmarks).mockRejectedValueOnce(new Error('排序服务异常'));
  await click(toolsAdmin.querySelector<HTMLElement>('[aria-label="前移：Zeta"]')!);
  expect(api.reorderBookmarks).toHaveBeenLastCalledWith([1, 2]);
  expect(document.body.textContent).toContain('排序服务异常');
  expect([...toolsAdmin.querySelectorAll('li a')].map((a) => a.textContent)).toEqual([
    expect.stringContaining('Alpha'),
    expect.stringContaining('Zeta'),
  ]);

  // 一键按名称排序
  await click(buttonWithText(toolsAdmin, '按最新添加'));
  expect(api.reorderBookmarks).toHaveBeenLastCalledWith([2, 1]);
});

it('登录后可在分类或未分类下直接点击添加并自动预选对应分类，顶栏添加继承当前分类', async () => {
  vi.useRealTimers();
  vi.mocked(api.createBookmark).mockImplementation(async (input) => ({
    ...item(88, input.title),
    url: input.url,
    categoryId: input.categoryId ?? null,
    visibility: input.visibility ?? 'public',
    effectiveVisibility: input.visibility ?? 'public',
    tags: input.tags ?? [],
  }));

  // 访客不渲染分类内添加按钮
  auth.authed = false;
  app = await mount(<Host initial={{ category: '工具' }} />);
  expect(app.container.querySelector('[aria-label^="添加书签到"]')).toBeNull();
  await app.cleanup();

  // 登录态：二级分类内直接添加自动预选该二级分类
  auth.authed = true;
  app = await mount(<Host initial={{ category: '工具' }} />);
  const addDev = app.container.querySelector<HTMLElement>('[aria-label="添加书签到「开发」"]')!;
  expect(addDev).not.toBeNull();
  await click(addDev);
  await act(() => vi.dynamicImportSettled());
  await act(async () => {});

  const dialog = document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!;
  expect(dialog.querySelector('#bookmark-category')?.textContent).toContain('开发');
  await fill(dialog.querySelector<HTMLInputElement>('#bookmark-url')!, 'https://dev.example.com');
  await fill(dialog.querySelector<HTMLInputElement>('#bookmark-title')!, '开发站点');
  await click(buttonWithText(dialog, '保存书签'));
  expect(api.createBookmark).toHaveBeenLastCalledWith(
    expect.objectContaining({
      title: '开发站点',
      url: 'https://dev.example.com',
      categoryId: 2,
    }),
  );

  // 顶栏「添加书签」默认继承当前浏览一级分类「工具」
  const headerAdd = buttonWithText(app.container, '添加书签');
  await click(headerAdd);
  await act(async () => {});
  const dialog2 = document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!;
  expect(dialog2.querySelector('#bookmark-category')?.textContent).toContain('工具');
  await click(buttonWithText(dialog2, '取消'));

  // 未分类视图直接添加自动预选「未分类」(categoryId: null)
  await click(
    buttonWithText(app.container.querySelector('[aria-label="分类导航"]') as HTMLElement, '未分类'),
  );
  const addUncat = app.container.querySelector<HTMLElement>('[aria-label="添加书签到未分类"]')!;
  expect(addUncat).not.toBeNull();
  await click(addUncat);
  await act(async () => {});
  const dialog3 = document.querySelector<HTMLElement>('[data-slot="dialog-content"]')!;
  expect(dialog3.querySelector('#bookmark-category')?.textContent).toContain('未分类');
});

it('全量标签接口失败时，书签卡片与更多标签浮层仍按跨端规范化恒等式高亮并一致切换筛选', async () => {
  vi.mocked(api.getTags).mockRejectedValue(new Error('标签服务暂时不可用'));
  vi.mocked(api.getBookmarks).mockResolvedValue({
    items: [
      {
        ...item(1, 'Node 指南'),
        categoryId: 1,
        categorySlug: '工具',
        categoryName: '工具',
        tags: ['Node.js', 'React', 'TypeScript', 'Web Dev'],
      },
    ],
    total: 1,
    nextCursor: null,
  });

  app = await mount(<Host initial={{ mode: 'site', tag: 'nodejs' }} />);

  // 卡片上可见标签 Node.js 在全量标签失败时依然精确高亮
  const nodeChip = [...app.container.querySelectorAll<HTMLButtonElement>('button')].find(
    (btn) => btn.textContent?.trim() === 'Node.js',
  )!;
  expect(nodeChip).toBeTruthy();
  expect(nodeChip.getAttribute('aria-pressed')).toBe('true');

  // 再次点击卡片标签取消筛选
  await click(nodeChip);
  expect(route.search.tag).toBeUndefined();

  // 点击更多标签浮层中的 Web Dev，写入规范化 slug 且在再次挂载/更新后高亮
  const moreButton = app.container.querySelector<HTMLButtonElement>(
    '[aria-label="查看其余 1 个标签：Node 指南"]',
  )!;
  await click(moreButton);
  const webDevChip = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (btn) => btn.textContent?.trim() === 'Web Dev',
  )!;
  expect(webDevChip).toBeTruthy();
  await click(webDevChip);
  expect(route.search.tag).toBe('web-dev');

  // 重新打开更多标签浮层，Web Dev 呈激活态
  const moreButtonAgain = app.container.querySelector<HTMLButtonElement>(
    '[aria-label="查看其余 1 个标签：Node 指南"]',
  )!;
  await click(moreButtonAgain);
  const activeWebDev = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (btn) => btn.textContent?.trim() === 'Web Dev',
  )!;
  expect(activeWebDev.getAttribute('aria-pressed')).toBe('true');
});
