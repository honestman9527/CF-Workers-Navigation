import type { Bookmark, BootstrapPayload, Category, Tag } from '@shared/api/types';

import { createStore, Provider } from 'jotai';
import { act, StrictMode, useEffect } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { useAuth } from '@/features/auth/useAuth';
import {
  consumeBootstrapSnapshot,
  invalidateBootstrapChannel,
  readBootstrapSnapshot,
  seedBootstrapSnapshot,
  startBootstrapPrefetch,
} from '@/features/bootstrap/store';
import { settingsStateAtom } from '@/features/settings/store';
import { useVisibilityDefaults } from '@/features/visibility/useVisibilityDefaults';

import { mount } from '../../render';

vi.mock('@/api/client', async () => {
  const { ApiError } = await import('@shared/api/client');
  return {
    api: {
      getBootstrap: vi.fn(),
      me: vi.fn(),
      login: vi.fn(),
      logout: vi.fn(),
    },
    ApiError,
    invalidateApiRequests: vi.fn(),
  };
});

const sampleCategory: Category = {
  id: 1,
  name: '常用',
  slug: 'common',
  parentId: null,
  icon: null,
  sortOrder: 0,
  systemKey: 'common',
  visibility: 'public',
  effectiveVisibility: 'public',
  bookmarkCount: 1,
};

const sampleTag: Tag = {
  id: 1,
  name: 'Docs',
  slug: 'docs',
  bookmarkCount: 1,
};

const sampleBookmark: Bookmark = {
  id: 10,
  title: 'Cloudflare',
  url: 'https://cloudflare.com',
  description: null,
  iconUrl: null,
  iconProxyUrl: null,
  categoryId: 1,
  categoryName: '常用',
  categorySlug: 'common',
  tags: ['Docs'],
  sortOrder: 0,
  visibility: 'public',
  effectiveVisibility: 'public',
  archivedAt: null,
  deletedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

function makePayload(authed: boolean): BootstrapPayload {
  return {
    authed,
    settings: {
      searchEngines: [],
      defaultEngineId: 'google',
      backgroundImageUrl: '',
      backgroundImageEnabled: false,
    },
    categories: [sampleCategory],
    tags: [sampleTag],
    initialFeeds: [
      {
        category: 'common',
        categoryOnly: true,
        page: { items: [sampleBookmark], nextCursor: null },
      },
    ],
    ...(authed
      ? {
          visibilityDefaults: {
            defaultCategoryVisibility: 'private',
            defaultBookmarkVisibility: 'private',
          },
        }
      : {}),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, '', '/');
  vi.mocked(api.me).mockRejectedValue(new Error('401'));
  vi.mocked(api.login).mockResolvedValue(undefined);
  vi.mocked(api.logout).mockResolvedValue(undefined);
});

describe('冷启动聚合水合通道与身份隔离生命周期', () => {
  it('在 StrictMode 下复用单次冷启动预取并回填设置、默认权限与一次性快照，首次消费后立即销毁', async () => {
    const store = createStore();
    const payload = makePayload(true);
    let resolveBootstrap!: (value: BootstrapPayload) => void;
    vi.mocked(api.getBootstrap).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveBootstrap = resolve;
        }),
    );

    startBootstrapPrefetch(store);
    expect(api.getBootstrap).toHaveBeenCalledOnce();

    const latestAuthRef: { current: ReturnType<typeof useAuth> | null } = { current: null };
    const latestDefaultsRef: { current: ReturnType<typeof useVisibilityDefaults>['data'] } = {
      current: null,
    };
    function VisibilityProbe() {
      const defaults = useVisibilityDefaults();
      useEffect(() => {
        latestDefaultsRef.current = defaults.data;
      });
      return null;
    }
    function AuthProbe() {
      const auth = useAuth();
      useEffect(() => {
        latestAuthRef.current = auth;
      });
      return (
        <>
          <output>{auth.loading ? 'loading' : auth.authed ? 'admin' : 'guest'}</output>
          {!auth.loading && auth.authed ? <VisibilityProbe /> : null}
        </>
      );
    }

    await mount(
      <StrictMode>
        <Provider store={store}>
          <AuthProbe />
        </Provider>
      </StrictMode>,
    );

    expect(api.me).not.toHaveBeenCalled();

    await act(async () => {
      resolveBootstrap(payload);
    });

    expect(latestAuthRef.current?.authed).toBe(true);
    expect(latestAuthRef.current?.loading).toBe(false);
    expect(store.get(settingsStateAtom).settings).toEqual(payload.settings);
    expect(latestDefaultsRef.current).toEqual(payload.visibilityDefaults);

    // 访客身份无法读取管理员快照
    expect(readBootstrapSnapshot(store, false)).toBeNull();
    const consumed = readBootstrapSnapshot(store, true);
    expect(consumed).toBe(payload);

    // 首次水合消费后立即同步销毁，无需等待固定延时定时器
    consumeBootstrapSnapshot(store, consumed);
    expect(readBootstrapSnapshot(store, true)).toBeNull();
  });

  it('在途预取期间发生登录/登出身份切换时中止旧预取并丢弃迟到响应', async () => {
    const store = createStore();
    let capturedSignal: AbortSignal | undefined;
    let resolveBootstrap!: (value: BootstrapPayload) => void;
    vi.mocked(api.getBootstrap).mockImplementation((_opts, signal) => {
      capturedSignal = signal;
      return new Promise((resolve) => {
        resolveBootstrap = resolve;
      });
    });

    startBootstrapPrefetch(store);

    let authApi!: ReturnType<typeof useAuth>;
    function AuthProbe() {
      authApi = useAuth();
      return <output>{authApi.authed ? 'admin' : 'guest'}</output>;
    }

    await mount(
      <Provider store={store}>
        <AuthProbe />
      </Provider>,
    );

    // 在冷启动预取尚未返回前用户主动登录，立即中止并作废旧预取
    await act(async () => {
      await authApi.login('dev-password');
    });
    expect(capturedSignal?.aborted).toBe(true);
    expect(authApi.authed).toBe(true);

    // 即使旧预取稍后以访客身份返回，也会被 epoch 检查丢弃，绝不覆盖登录态或注入快照
    await act(async () => {
      resolveBootstrap(makePayload(false));
    });
    expect(authApi.authed).toBe(true);
    expect(readBootstrapSnapshot(store, false)).toBeNull();
    expect(readBootstrapSnapshot(store, true)).toBeNull();
  });

  it('登出或会话失效立即销毁未消费的私有快照', async () => {
    const store = createStore();
    const adminPayload = makePayload(true);
    seedBootstrapSnapshot(store, adminPayload);
    expect(readBootstrapSnapshot(store, true)).toBe(adminPayload);

    invalidateBootstrapChannel(store);
    expect(readBootstrapSnapshot(store, true)).toBeNull();
  });

  it('冷启动预取失败时自动回退到 /auth/me 确认登录身份', async () => {
    const store = createStore();
    vi.mocked(api.getBootstrap).mockRejectedValueOnce(new Error('bootstrap 503'));
    vi.mocked(api.me).mockResolvedValueOnce({ ok: true });

    startBootstrapPrefetch(store);

    let authState!: ReturnType<typeof useAuth>;
    function AuthProbe() {
      authState = useAuth();
      return (
        <output>{authState.loading ? 'loading' : authState.authed ? 'admin' : 'guest'}</output>
      );
    }

    await mount(
      <Provider store={store}>
        <AuthProbe />
      </Provider>,
    );

    expect(api.me).toHaveBeenCalledOnce();
    expect(authState.loading).toBe(false);
    expect(authState.authed).toBe(true);
  });
});
