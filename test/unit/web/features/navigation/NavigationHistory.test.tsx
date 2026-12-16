import type { Bookmark, Category } from '@shared/api/types';

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { Provider, createStore } from 'jotai';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { NavigationPage } from '@/features/navigation/NavigationPage';
import { parseNavigationSearch } from '@/features/navigation/search';

import { buttonWithText, click, mount } from '../../render';

vi.mock('@/features/auth/useAuthContext', () => ({ useAuthContext: () => ({ authed: false }) }));
vi.mock('@/features/layout/BrandIcon', () => ({ BrandIcon: () => null }));
vi.mock('@/api/client', async () => {
  const { ApiError } = await import('@shared/api/client');
  return {
    api: {
      getCategories: vi.fn(),
      getBookmarks: vi.fn(),
      getTags: vi.fn(),
      getPublicSettings: vi.fn(),
      searchBookmarks: vi.fn(),
    },
    ApiError,
  };
});

const originalScrollIntoView = Element.prototype.scrollIntoView;

afterEach(() => {
  Element.prototype.scrollIntoView = originalScrollIntoView;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('真实Router前后退恢复单一分类与追加内容，不重复锚点跳转', async () => {
  vi.stubGlobal('IntersectionObserver', undefined);
  vi.spyOn(window, 'scrollTo').mockImplementation((options: number | ScrollToOptions) => {
    if (typeof options === 'object') {
      if (options.top === 720) {
        expect(document.querySelector('#section-category-react')?.textContent).toContain(
          'react-105',
        );
      }
      Object.defineProperty(window, 'scrollY', { configurable: true, value: options.top ?? 0 });
    }
  });
  Element.prototype.scrollIntoView = vi.fn();

  vi.mocked(api.getPublicSettings).mockResolvedValue({
    searchEngines: [],
    defaultEngineId: 'google',
    backgroundImageUrl: '',
    backgroundImageEnabled: false,
  });
  vi.mocked(api.getCategories).mockResolvedValue([
    { id: 1, slug: 'tools', name: '工具', parentId: null, sortOrder: 0 },
    { id: 2, slug: 'frontend', name: '前端', parentId: 1, sortOrder: 0 },
    { id: 3, slug: 'react', name: 'React', parentId: 1, sortOrder: 0 },
    { id: 4, slug: 'reading', name: '阅读', parentId: null, sortOrder: 1 },
    { id: 5, slug: 'blogs', name: '博客', parentId: 4, sortOrder: 0 },
  ] as Category[]);
  vi.mocked(api.getTags).mockResolvedValue([]);
  vi.mocked(api.getBookmarks).mockImplementation(async (options) => {
    const name = options?.category ?? 'common';
    const id = name.length + (options?.cursor ? 100 : 0);
    return {
      items: [{ id, title: `${name}-${id}`, url: `https://example.com/${id}` } as Bookmark],
      nextCursor: options?.category === 'react' && !options.cursor ? 'next' : null,
    };
  });

  const root = createRootRoute({ component: Outlet });
  const index = createRoute({
    getParentRoute: () => root,
    path: '/',
    validateSearch: parseNavigationSearch,
    component: NavigationPage,
  });
  const router = createRouter({
    routeTree: root.addChildren([index]),
    history: createMemoryHistory({ initialEntries: ['/?category=react'] }),
    scrollRestoration: ({ location }) => location.pathname !== '/',
  });

  const { container } = await mount(
    <Provider store={createStore()}>
      <RouterProvider router={router} />
    </Provider>,
  );
  await act(() => router.load());

  expect(
    container
      .querySelector('#section-category-tools')
      ?.querySelector('[aria-current="location"] h3')?.textContent,
  ).toBe('React');
  expect(container.querySelector('#section-category-tools')?.textContent).not.toContain(
    'react-105',
  );
  await click(buttonWithText(container, '加载更多网站'));
  expect(container.querySelector('#section-category-tools')?.textContent).toContain('react-105');

  Object.defineProperty(window, 'scrollY', { configurable: true, value: 720 });
  window.dispatchEvent(new Event('scroll'));
  await click(
    buttonWithText(container.querySelector('[aria-label="分类导航"]') as HTMLElement, '阅读'),
  );
  expect(router.state.location.search).toMatchObject({ category: 'reading' });
  expect(container.querySelector('#section-category-blogs h3')?.textContent).toBe('博客');

  Object.defineProperty(window, 'scrollY', { configurable: true, value: 1200 });
  window.dispatchEvent(new Event('scroll'));
  const requests = vi.mocked(api.getBookmarks).mock.calls.length;
  const anchors = vi.mocked(Element.prototype.scrollIntoView).mock.calls.length;

  await act(async () => {
    router.history.go(-1);
    await router.load();
  });
  expect(
    container
      .querySelector('#section-category-tools')
      ?.querySelector('[aria-current="location"] h3')?.textContent,
  ).toBe('React');
  expect(container.querySelector('#section-category-tools')?.textContent).toContain('react-105');
  expect(container.querySelector('#section-category-reading')).toBeNull();
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 720, behavior: 'instant' });

  await act(async () => {
    router.history.go(1);
    await router.load();
  });
  expect(container.querySelector('#section-category-blogs h3')?.textContent).toBe('博客');
  expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 1200, behavior: 'instant' });
  expect(api.getBookmarks).toHaveBeenCalledTimes(requests);
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(anchors);
});
