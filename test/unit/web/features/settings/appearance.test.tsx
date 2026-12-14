// @vitest-environment jsdom
import type { PublicSettings, Settings } from '@shared/api/types';

import { Provider, createStore } from 'jotai';
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { SettingsTab } from '@/features/admin/SettingsTab';
import {
  adminSidebarOpenAtom,
  bgBlurAtom,
  paletteAtom,
  themeAtom,
  updateSettingsCacheAtom,
} from '@/features/settings/store';
import { AppearanceDomSync, useAppearance, useTheme } from '@/hooks/useAppearance';

import { fill, mount } from '../../render';

vi.mock('@/features/auth/useAuthContext', () => ({
  useAuthContext: () => ({ authed: true, logout: vi.fn() }),
}));
vi.mock('@/api/client', () => ({
  api: {
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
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

const BASE_SETTINGS: Settings = {
  searchEngines: [],
  defaultEngineId: 'google',
  faviconProxyEnabled: false,
  faviconProxyUrl: '',
  backgroundImageUrl: '',
  backgroundImageEnabled: false,
  defaultCategoryVisibility: 'public',
  defaultBookmarkVisibility: 'public',
};

let app: Awaited<ReturnType<typeof mount>> | undefined;
let prefersDark = false;
const mediaListeners = new Set<() => void>();

function installMatchMedia() {
  const media = {
    get matches() {
      return prefersDark;
    },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: (_: string, listener: () => void) => mediaListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => mediaListeners.delete(listener),
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  };
  window.matchMedia = vi.fn().mockImplementation((query: string) =>
    query.includes('prefers-color-scheme')
      ? media
      : {
          matches: false,
          media: query,
          onchange: null,
          addEventListener() {},
          removeEventListener() {},
          addListener() {},
          removeListener() {},
          dispatchEvent: () => false,
        },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  prefersDark = false;
  mediaListeners.clear();
  installMatchMedia();
  document.documentElement.classList.remove('dark', 'light', 'has-background');
  document.documentElement.style.removeProperty('--bg-image');
  document.documentElement.style.removeProperty('--bg-blur');
  document.documentElement.style.removeProperty('--bg-overlay-opacity');
  if (!document.querySelector('meta[name="color-scheme"]')) {
    const meta = document.createElement('meta');
    meta.name = 'color-scheme';
    meta.content = 'light dark';
    document.head.appendChild(meta);
  }
  if (!document.getElementById('site-favicon')) {
    const link = document.createElement('link');
    link.id = 'site-favicon';
    link.rel = 'icon';
    link.href = '/hm-light.svg?v=1';
    document.head.appendChild(link);
  }
  vi.mocked(api.getSettings).mockResolvedValue(BASE_SETTINGS);
});

afterEach(async () => {
  if (app) {
    await app.cleanup();
    app = undefined;
  }
  vi.restoreAllMocks();
});

describe('外观、主题、壁纸与草稿预览深模块', () => {
  it('首页、后台与登录页任意切换后，根布局唯一同步适配器持续响应系统明暗变更', async () => {
    const store = createStore();
    store.set(themeAtom, 'system');

    let switchPage!: (page: 'home' | 'admin' | 'login') => void;
    function ChildReader() {
      const { resolvedTheme } = useTheme();
      return <span data-testid="resolved">{resolvedTheme}</span>;
    }
    function AppShell() {
      const [page, setPage] = useState<'home' | 'admin' | 'login'>('home');
      switchPage = setPage;
      return (
        <>
          <AppearanceDomSync showWallpaper={page === 'home'} />
          {page === 'home' ? <ChildReader /> : null}
          {page === 'admin' ? <ChildReader /> : null}
          {page === 'login' ? <main>登录页</main> : null}
        </>
      );
    }

    app = await mount(
      <Provider store={store}>
        <AppShell />
      </Provider>,
    );
    expect(document.documentElement.classList.contains('light')).toBe(true);

    // 切换至管理后台再切至无主题消费的登录页，系统明暗切换监听不得失锁
    await act(() => switchPage('admin'));
    await act(() => switchPage('login'));
    expect(mediaListeners.size).toBe(1);

    await act(() => {
      prefersDark = true;
      mediaListeners.forEach((listener) => listener());
    });
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.getElementById('site-favicon')?.getAttribute('href')).toBe('/hm-dark.svg?v=1');

    await act(() => {
      prefersDark = false;
      mediaListeners.forEach((listener) => listener());
    });
    expect(document.documentElement.classList.contains('light')).toBe(true);
  });

  it('设置页草稿处于未保存脏态时，侧边栏即时切主题与主题色同步协调且未保存离开可靠回滚其余字段', async () => {
    const store = createStore();
    store.set(themeAtom, 'light');
    store.set(paletteAtom, 'indigo');
    store.set(bgBlurAtom, 12);

    let sidebarSetTheme!: ReturnType<typeof useTheme>['setTheme'];
    let sidebarSetPalette!: ReturnType<typeof useAppearance>['setPalette'];
    let setShowSettings!: (open: boolean) => void;

    function SidebarProxy() {
      const { setTheme } = useTheme();
      const { setPalette } = useAppearance();
      sidebarSetTheme = setTheme;
      sidebarSetPalette = setPalette;
      return null;
    }

    function Workspace() {
      const [showSettings, setOpen] = useState(true);
      setShowSettings = setOpen;
      return (
        <>
          <AppearanceDomSync showWallpaper={false} />
          <SidebarProxy />
          {showSettings ? <SettingsTab /> : <p>已离开设置页</p>}
        </>
      );
    }

    app = await mount(
      <Provider store={store}>
        <Workspace />
      </Provider>,
    );

    // 修改草稿中的背景模糊度，使草稿进入未保存脏态
    const blurInput = app.container.querySelector<HTMLInputElement>('#local-bg-blur')!;
    expect(blurInput).not.toBeNull();
    await fill(blurInput, '24');
    expect(document.documentElement.style.getPropertyValue('--bg-blur')).toBe('24px');

    // 草稿脏态期间，模拟侧边栏即时切换主题与主题色：必须同时更新持久化与当前草稿，立即反映到 DOM
    await act(() => {
      sidebarSetTheme('dark');
      sidebarSetPalette('emerald');
    });
    expect(store.get(themeAtom)).toBe('dark');
    expect(store.get(paletteAtom)).toBe('emerald');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.palette).toBe('emerald');
    expect(document.documentElement.style.getPropertyValue('--bg-blur')).toBe('24px');

    // 未点击保存直接离开设置页：侧边栏已提交的主题与主题色保留，未保存的模糊度回滚至 12px
    await act(() => setShowSettings(false));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.palette).toBe('emerald');
    expect(document.documentElement.style.getPropertyValue('--bg-blur')).toBe('12px');
  });

  it('根级壁纸同步仅在前台启用、过滤非法 URL 并在离开前台时清理', async () => {
    const store = createStore();
    const setPublic = (settings: PublicSettings) => store.set(updateSettingsCacheAtom, settings);
    setPublic({
      searchEngines: [],
      defaultEngineId: 'google',
      backgroundImageUrl: 'https://cdn.example.com/bg.jpg',
      backgroundImageEnabled: true,
    });

    let toggleWallpaper!: (show: boolean) => void;
    function Host() {
      const [show, setShow] = useState(true);
      toggleWallpaper = setShow;
      return <AppearanceDomSync showWallpaper={show} />;
    }

    app = await mount(
      <Provider store={store}>
        <Host />
      </Provider>,
    );
    expect(document.documentElement.classList.contains('has-background')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--bg-image')).toBe(
      'url("https://cdn.example.com/bg.jpg")',
    );

    await act(() => toggleWallpaper(false));
    expect(document.documentElement.classList.contains('has-background')).toBe(false);
    expect(document.documentElement.style.getPropertyValue('--bg-image')).toBe('');

    await act(() => {
      setPublic({
        searchEngines: [],
        defaultEngineId: 'google',
        backgroundImageUrl: 'javascript:alert(1)',
        backgroundImageEnabled: true,
      });
      toggleWallpaper(true);
    });
    expect(document.documentElement.classList.contains('has-background')).toBe(false);
  });

  it('本地存储受限时，后台侧边栏折叠状态纳入同一韧性存储并回退至会话内存', async () => {
    const blocked = () => {
      throw new DOMException('Storage blocked', 'SecurityError');
    };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked);

    const store = createStore();
    let setAdminOpen!: (open: boolean) => void;
    function Probe() {
      const { adminSidebarOpen, setAdminSidebarOpen } = useAppearance();
      setAdminOpen = setAdminSidebarOpen;
      return <span data-testid="admin-open">{String(adminSidebarOpen)}</span>;
    }
    app = await mount(
      <Provider store={store}>
        <Probe />
      </Provider>,
    );
    expect(app.container.textContent).toBe('true');

    await act(() => setAdminOpen(false));
    expect(store.get(adminSidebarOpenAtom)).toBe(false);
    expect(app.container.textContent).toBe('false');
  });
});
