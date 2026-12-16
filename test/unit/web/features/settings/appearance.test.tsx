import type { PublicSettings, Settings } from '@shared/api/types';

import { FRONT_SIDEBAR_STORAGE_KEY, PALETTE_STORAGE_KEY, THEME_STORAGE_KEY } from '@shared';
import { Provider, createStore } from 'jotai';
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { SettingsTab } from '@/features/admin/SettingsTab';
import { BrandIcon } from '@/features/layout/BrandIcon';
import { updateSettingsCacheAtom } from '@/features/settings/store';
import {
  AppearanceDomSync,
  useAppearance,
  useAppearanceDraft,
  useTheme,
} from '@/hooks/useAppearance';

import { fill, mount } from '../../render';

vi.mock('@/features/auth/useAuthContext', () => ({
  useAuthContext: () => ({ authed: true, logout: vi.fn() }),
}));
vi.mock('@/api/client', async () => {
  const { ApiError } = await import('@shared/api/client');
  return {
    api: {
      getSettings: vi.fn(),
      updateSettings: vi.fn(),
    },
    ApiError,
  };
});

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
  prefersDark = false;
  mediaListeners.clear();
  installMatchMedia();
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

afterEach(() => {
  vi.restoreAllMocks();
});

describe('外观、主题、壁纸、草稿预览与存储韧性', () => {
  it('首页、后台与登录页任意切换后，根布局同步适配器持续响应系统明暗变更', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'system');
    let switchPage!: (page: 'home' | 'admin' | 'login') => void;

    function ChildReader() {
      const { resolvedTheme } = useTheme();
      return <span>{resolvedTheme}</span>;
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

    await mount(
      <Provider store={createStore()}>
        <AppShell />
      </Provider>,
    );
    expect(document.documentElement.classList.contains('light')).toBe(true);

    await act(() => switchPage('admin'));
    await act(() => switchPage('login'));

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

  it('设置页草稿处于未保存脏态时，侧边栏即时切主题与主题色同步协调，离开页面可靠回滚未保存字段', async () => {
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

    const { container } = await mount(
      <Provider store={createStore()}>
        <Workspace />
      </Provider>,
    );

    const blurInput = container.querySelector<HTMLInputElement>('#local-bg-blur')!;
    await fill(blurInput, '24');
    expect(document.documentElement.style.getPropertyValue('--bg-blur')).toBe('24px');

    await act(() => {
      sidebarSetTheme('dark');
      sidebarSetPalette('emerald');
    });
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.palette).toBe('emerald');
    expect(document.documentElement.style.getPropertyValue('--bg-blur')).toBe('24px');

    await act(() => setShowSettings(false));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.dataset.palette).toBe('emerald');
    expect(document.documentElement.style.getPropertyValue('--bg-blur')).toBe('12px');
  });

  it('主题消费者（BrandIcon）重新挂载不会冲掉设置页实时主题预览', async () => {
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

    const { container } = await mount(
      <Provider store={createStore()}>
        <DraftHost />
      </Provider>,
    );
    await act(() => previewDark());
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    await act(() => setShowIcon(true));
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/hm-dark.svg?v=1');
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

    await mount(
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

  it('跨标签页 storage 事件同步主题色与前台侧栏折叠状态', async () => {
    function Probe() {
      const { frontSidebarOpen, palette } = useAppearance();
      return (
        <>
          <AppearanceDomSync showWallpaper={false} />
          <output>{`${palette}:${frontSidebarOpen}`}</output>
        </>
      );
    }

    const { container } = await mount(
      <Provider store={createStore()}>
        <Probe />
      </Provider>,
    );
    expect(container.textContent).toBe('indigo:true');

    await act(() => {
      localStorage.setItem(PALETTE_STORAGE_KEY, 'rose');
      window.dispatchEvent(
        new StorageEvent('storage', { key: PALETTE_STORAGE_KEY, newValue: 'rose' }),
      );
      localStorage.setItem(FRONT_SIDEBAR_STORAGE_KEY, 'false');
      window.dispatchEvent(
        new StorageEvent('storage', { key: FRONT_SIDEBAR_STORAGE_KEY, newValue: 'false' }),
      );
    });
    expect(container.textContent).toBe('rose:false');
    expect(document.documentElement.dataset.palette).toBe('rose');
  });

  it('本地存储受限或写入失败时，主题与侧栏状态回退至会话内存且重新挂载保留', async () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });

    let setThemeFn!: ReturnType<typeof useTheme>['setTheme'];
    let setAdminOpenFn!: ReturnType<typeof useAppearance>['setAdminSidebarOpen'];
    function Probe() {
      const { theme, setTheme } = useTheme();
      const { adminSidebarOpen, setAdminSidebarOpen } = useAppearance();
      setThemeFn = setTheme;
      setAdminOpenFn = setAdminSidebarOpen;
      return (
        <>
          <AppearanceDomSync showWallpaper={false} />
          <output>{`${theme}:${adminSidebarOpen}`}</output>
        </>
      );
    }

    const first = await mount(
      <Provider store={createStore()}>
        <Probe />
      </Provider>,
    );
    await act(() => {
      setThemeFn('dark');
      setAdminOpenFn(false);
    });
    expect(first.container.textContent).toBe('dark:false');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    await first.cleanup();

    // 重新挂载新 store：保留内存偏好，不被旧 localStorage('light') 覆盖
    const second = await mount(
      <Provider store={createStore()}>
        <Probe />
      </Provider>,
    );
    expect(second.container.textContent).toBe('dark:false');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});
