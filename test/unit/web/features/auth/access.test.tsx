import type { Bookmark } from '@shared/api/types';

import { createMemoryHistory } from '@tanstack/react-router';
import { act, useCallback } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api, ApiError, invalidateApiRequests } from '@/api/client';
import App from '@/App';
import { useAuthContext } from '@/features/auth/useAuthContext';
import { useApiData } from '@/hooks/useApiData';
import { router } from '@/router';

import { buttonWithText, click, mount } from '../../render';

vi.mock('@/api/client', async () => {
  const { ApiError: RealApiError } = await import('@shared/api/client');
  return {
    api: { me: vi.fn(), login: vi.fn(), logout: vi.fn(), getBookmarks: vi.fn() },
    invalidateApiRequests: vi.fn(),
    ApiError: RealApiError,
  };
});
vi.mock('@/features/navigation/NavigationPage', () => ({
  NavigationPage: function Page() {
    const auth = useAuthContext();
    const load = useCallback((signal: AbortSignal) => api.getBookmarks({}, signal), []);
    const { data } = useApiData(load);
    return (
      <main>
        <span>{auth.authed ? '管理员' : '游客'}</span>
        <p>{data?.items.map((item) => item.title).join(',')}</p>
        <input aria-label="编辑草稿" defaultValue="" />
        <button type="button" onClick={() => auth.login('password')}>
          登录测试
        </button>
        <button type="button" onClick={() => auth.logout()}>
          退出测试
        </button>
      </main>
    );
  },
}));
vi.mock('@/pages/LoginPage', () => ({ LoginPage: () => <p>登录页面</p> }));

function privateBookmark(title: string): Bookmark {
  return {
    id: 1,
    title,
    url: 'https://private.example.com',
    visibility: 'private',
    effectiveVisibility: 'private',
    description: null,
    iconUrl: null,
    sortOrder: 0,
    categoryId: null,
    categoryName: null,
    categorySlug: null,
    tags: [],
    archivedAt: null,
    deletedAt: null,
    createdAt: '2026-09-19',
    updatedAt: '2026-09-19',
  };
}

async function renderApp(path = '/') {
  router.update({
    context: router.options.context,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  const app = await mount(<App />);
  await act(async () => {
    await router.load();
  });
  return app;
}

async function clickAction(container: HTMLElement, text: string) {
  await click(buttonWithText(container, text));
  await act(async () => {
    await router.load();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  vi.mocked(api.me).mockRejectedValue(new ApiError(401, 'unauthorized', 'unauthorized'));
  vi.mocked(api.login).mockResolvedValue(undefined);
  vi.mocked(api.logout).mockResolvedValue(undefined);
  vi.mocked(api.getBookmarks).mockResolvedValue({ items: [], nextCursor: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

it('游客可直接打开前台，后台深链要求登录并保留返回地址', async () => {
  const { container } = await renderApp('/launch?q=hello');
  expect(container.textContent).toContain('游客');
  expect(router.state.location.pathname).toBe('/');
  expect(router.state.location.search).toMatchObject({ mode: 'web', q: 'hello' });
  await act(async () => {
    await router.navigate({ href: '/admin/settings' });
  });
  expect(router.state.location.pathname).toBe('/login');
  expect(router.state.location.search.redirect).toBe('/admin/settings');
});

it('登录退出重新取数，取消旧私有请求且不会被迟到响应覆盖', async () => {
  const { container } = await renderApp();
  vi.mocked(api.me).mockResolvedValue({ ok: true });
  let late!: (value: Awaited<ReturnType<typeof api.getBookmarks>>) => void;
  vi.mocked(api.getBookmarks).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        late = resolve;
      }),
  );
  await clickAction(container, '登录测试');
  expect(container.textContent).toContain('管理员');
  const privateSignal = vi.mocked(api.getBookmarks).mock.calls.at(-1)![1];
  vi.mocked(api.me).mockRejectedValue(new ApiError(401, 'expired', 'unauthorized'));
  await clickAction(container, '退出测试');
  expect(container.textContent).toContain('游客');
  expect(privateSignal?.aborted).toBe(true);
  expect(invalidateApiRequests).toHaveBeenCalled();
  await act(async () => late({ items: [privateBookmark('迟到私有信息')], nextCursor: null }));
  expect(container.textContent).not.toContain('迟到私有信息');
  expect(api.getBookmarks).toHaveBeenCalledTimes(3);
});

it('服务端确认会话失效后清除已加载私有内容', async () => {
  vi.mocked(api.me).mockResolvedValue({ ok: true });
  vi.mocked(api.getBookmarks).mockResolvedValueOnce({
    items: [privateBookmark('已加载私有内容')],
    nextCursor: null,
  });
  const { container } = await renderApp();
  expect(container.textContent).toContain('已加载私有内容');
  vi.mocked(api.me).mockRejectedValue(new ApiError(401, 'expired', 'unauthorized'));
  await act(async () => {
    window.dispatchEvent(new Event('nav-session-expired'));
  });
  await act(async () => {
    await router.load();
  });
  expect(container.textContent).toContain('游客');
  expect(container.textContent).not.toContain('已加载私有内容');
});

it('网络及服务端故障保留已确认身份、私有内容和草稿，明确 401 才清除', async () => {
  vi.mocked(api.me).mockResolvedValue({ ok: true });
  vi.mocked(api.getBookmarks).mockResolvedValueOnce({
    items: [privateBookmark('草稿所属私有内容')],
    nextCursor: null,
  });
  const { container } = await renderApp();
  const input = container.querySelector('input')!;
  input.value = '尚未保存的编辑内容';
  for (const error of [new TypeError('网络中断'), new ApiError(503, '服务暂不可用')]) {
    vi.mocked(api.me).mockRejectedValueOnce(error);
    await act(async () => window.dispatchEvent(new Event('focus')));
    expect(container.textContent).toContain('管理员');
    expect(container.textContent).toContain('草稿所属私有内容');
    expect(container.querySelector('input')).toBe(input);
    expect(input.value).toBe('尚未保存的编辑内容');
  }
  expect(api.getBookmarks).toHaveBeenCalledOnce();
  vi.mocked(api.me).mockRejectedValueOnce(new ApiError(401, '会话已过期', 'unauthorized'));
  await act(async () => window.dispatchEvent(new Event('focus')));
  await act(async () => router.load());
  expect(container.textContent).toContain('游客');
  expect(container.textContent).not.toContain('草稿所属私有内容');
  expect(container.querySelector('input')).not.toBe(input);
  expect(container.querySelector('input')?.value).toBe('');
});

it('旧书签柜参数映射到统一首页，浏览器前后退恢复模式与筛选', async () => {
  await renderApp('/workspace?q=React&category=tools&tag=code&page=4&cursor=obsolete');
  expect(router.state.location.pathname).toBe('/');
  expect(router.state.location.search).toEqual({
    mode: 'site',
    q: 'React',
    category: 'tools',
    tag: 'code',
  });
  await act(async () => {
    await router.navigate({ to: '/', search: { mode: 'web', q: 'new', engine: 'bing' } });
  });
  await act(async () => {
    router.history.back();
    await router.load();
  });
  expect(router.state.location.search).toMatchObject({ mode: 'site', q: 'React', tag: 'code' });
  await act(async () => {
    router.history.forward();
    await router.load();
  });
  expect(router.state.location.search).toEqual({ mode: 'web', q: 'new', engine: 'bing' });
});

it('未登录访客不因窗口聚焦或定时轮询重复请求 /auth/me', async () => {
  vi.useFakeTimers();
  try {
    const { container } = await renderApp('/');
    expect(container.textContent).toContain('游客');
    expect(api.me).toHaveBeenCalledTimes(1);

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(180_000);
    });
    expect(api.me).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});
