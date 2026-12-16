import type { AuthContext } from '@/features/auth/context';
import type { Settings } from '@shared/api/types';

import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { createStore, Provider } from 'jotai';
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { invalidateApiRequests } from '@/api/client';
import { SettingsTab } from '@/features/admin/SettingsTab';

import { buttonWithText, click, mount } from '../../render';

afterEach(() => {
  invalidateApiRequests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('通过设备接口展示浏览器、系统和到期时间，并可单独退出其他设备', async () => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const settings: Settings = {
    defaultCategoryVisibility: 'public',
    defaultBookmarkVisibility: 'public',
    faviconProxyUrl: 'https://icon.horse/icon/{domain}',
    faviconProxyEnabled: true,
    backgroundImageUrl: '',
    backgroundImageEnabled: false,
    defaultEngineId: 'google',
    searchEngines: [],
  };
  const createdAt = Math.floor(Date.now() / 1000);
  const expiresAt = createdAt + 7 * 86400;
  let sessions = [
    {
      id: 'windows-session',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/143.0',
      createdAt,
      expiresAt,
      current: true,
    },
    {
      id: 'mac-session',
      userAgent: 'Mozilla/5.0 (Macintosh) Safari/605.1',
      createdAt,
      expiresAt,
      current: false,
    },
  ];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const path = new URL(String(input), 'https://nav.example.com').pathname;
    if (path === '/api/v1/settings') return Response.json(settings);
    if (path === '/api/v1/auth/sessions') return Response.json(sessions);
    if (path === '/api/v1/auth/sessions/mac-session' && init?.method === 'DELETE') {
      sessions = sessions.filter((session) => session.id !== 'mac-session');
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request ${init?.method ?? 'GET'} ${path}`);
  });
  vi.stubGlobal('fetch', fetch);
  const root = createRootRouteWithContext<{ auth: AuthContext }>()({
    component: SettingsTab,
  });
  const router = createRouter({
    routeTree: root,
    history: createMemoryHistory({ initialEntries: ['/'] }),
    context: { auth: { authed: true, login: async () => {}, logout: async () => {} } },
  });
  const { container } = await mount(
    <Provider store={createStore()}>
      <RouterProvider router={router} />
    </Provider>,
  );
  await act(() => router.load());
  await click(buttonWithText(container, '访问与隐私'));

  expect(container.textContent).toContain('Chrome · Windows · 当前设备');
  expect(container.textContent).toContain('Safari · macOS');
  expect(container.textContent).toContain(`登录于 ${new Date(createdAt * 1000).toLocaleString()}`);
  expect(container.textContent).toContain(`到期于 ${new Date(expiresAt * 1000).toLocaleString()}`);
  expect(container.textContent).not.toContain('关闭浏览器后失效');

  const exitButtons = [...container.querySelectorAll<HTMLButtonElement>('button')].filter(
    (button) => button.textContent?.trim() === '退出设备',
  );
  expect(exitButtons).toHaveLength(2);
  await click(exitButtons[1]);

  expect(fetch).toHaveBeenCalledWith(
    '/api/v1/auth/sessions/mac-session',
    expect.objectContaining({ method: 'DELETE' }),
  );
  expect(container.textContent).not.toContain('Safari · macOS');
  expect(container.textContent).toContain('Chrome · Windows · 当前设备');
});
