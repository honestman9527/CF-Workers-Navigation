import { Provider, createStore } from 'jotai';
import { act, type ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { Toaster } from '@/components/ui/toast';
import { AdminPage } from '@/features/admin/AdminPage';
import { AppearanceDomSync } from '@/hooks/useAppearance';

import { click, mount, pressKey } from '../../render';

const mocks = vi.hoisted(() => ({ logout: vi.fn() }));
vi.mock('@/features/auth/useAuthContext', () => ({
  useAuthContext: () => ({ logout: mocks.logout }),
}));
vi.mock('@tanstack/react-router', () => ({
  useLocation: () => ({ pathname: '/admin' }),
  Outlet: () => <p>页面内容</p>,
  Link: ({ to, onClick, ...props }: ComponentProps<'a'> & { to: string }) => (
    <a
      {...props}
      href={to}
      onClick={(event) => {
        event.preventDefault();
        onClick?.(event);
      }}
    />
  ),
}));

const mediaListeners = new Set<() => void>();
let dark = false;

beforeEach(() => {
  vi.clearAllMocks();
  dark = false;
  mediaListeners.clear();
  mocks.logout.mockResolvedValue(undefined);
  if (!document.querySelector('meta[name="color-scheme"]')) {
    const meta = document.createElement('meta');
    meta.name = 'color-scheme';
    meta.content = 'light dark';
    document.head.appendChild(meta);
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function setup(width = 1440) {
  const themeMedia = {
    get matches() {
      return dark;
    },
    addEventListener: (_: string, listener: () => void) => mediaListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => mediaListeners.delete(listener),
  };
  window.matchMedia = vi
    .fn()
    .mockImplementation((query: string) =>
      query.includes('prefers-color')
        ? themeMedia
        : { matches: width < 1024, addEventListener() {}, removeEventListener() {} },
    );
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  return mount(
    <Provider store={createStore()}>
      <AppearanceDomSync showWallpaper={false} />
      <AdminPage />
      <Toaster />
    </Provider>,
  );
}

function button(label: string) {
  return document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
}

function radioItem(text: string) {
  return [...document.querySelectorAll<HTMLElement>('[role="radio"]')].find(
    (item) => item.textContent?.trim() === text,
  )!;
}

async function openAppearanceMenu() {
  const trigger = button('外观与主题设置');
  if (trigger.getAttribute('aria-expanded') !== 'true') await click(trigger);
}

it('桌面侧栏可折叠为图标导航、保留焦点、持久化并支持快捷键展开', async () => {
  const app = await setup();
  const homeLink = app.container.querySelector<HTMLAnchorElement>('a[href="/"]');
  expect(homeLink).not.toBeNull();

  const toggle = button('收起管理导航');
  toggle.focus();
  await click(toggle);
  expect(localStorage.getItem('nav-admin-sidebar-open')).toBe('false');
  const expandedToggle = button('展开管理导航');
  expect(expandedToggle).toBe(toggle);
  expect(document.activeElement).toBe(expandedToggle);
  expect(app.container.querySelector('a[aria-label="书签"]')).not.toBeNull();
  expect(app.container.querySelector('a[aria-label="返回前台"]')).not.toBeNull();

  await app.cleanup();
  await setup();
  expect(button('展开管理导航').getAttribute('aria-expanded')).toBe('false');
  await pressKey(window, 'b', { ctrlKey: true });
  expect(button('收起管理导航').getAttribute('aria-expanded')).toBe('true');
});

it('后台外观菜单支持主题与主题色切换、color-scheme meta 同步与 Escape 焦点恢复', async () => {
  await setup();
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')!;
  expect(meta.content).toBe('light');

  const appearanceBtn = button('外观与主题设置');
  await openAppearanceMenu();
  expect(document.querySelector('[role="radiogroup"][aria-label="主题"]')).not.toBeNull();
  expect(document.querySelector('[role="radiogroup"][aria-label="主题色"]')).not.toBeNull();

  await click(radioItem('暗色'));
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(meta.content).toBe('dark');

  await openAppearanceMenu();
  await click(radioItem('亮色'));
  expect(document.documentElement.classList.contains('light')).toBe(true);
  expect(meta.content).toBe('light');

  await openAppearanceMenu();
  await click(radioItem('跟随系统'));
  expect(meta.content).toBe('light dark');

  await openAppearanceMenu();
  await click(radioItem('翡翠森语'));
  expect(document.documentElement.dataset.palette).toBe('emerald');

  await openAppearanceMenu();
  await click(radioItem('自定义'));
  await click(document.querySelector<HTMLButtonElement>('[aria-label="选择自定义色 #7c3aed"]')!);
  expect(document.documentElement.dataset.palette).toBe('custom');
  expect(document.documentElement.style.getPropertyValue('--custom-primary')).toBe('#7c3aed');

  await openAppearanceMenu();
  await pressKey(document.activeElement!, 'Escape');
  expect(appearanceBtn.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(appearanceBtn);

  await click(button('收起管理导航'));
  await act(() => {
    dark = true;
    mediaListeners.forEach((listener) => listener());
  });
  expect(document.documentElement.classList.contains('dark')).toBe(true);
});

it('移动抽屉中切换主题保留抽屉，返回前台后关闭且不改变桌面偏好', async () => {
  localStorage.setItem('nav-admin-sidebar-open', 'false');
  await setup(375);
  await click(button('展开管理导航'));
  await openAppearanceMenu();
  await click(radioItem('暗色'));
  expect(button('收起管理导航').getAttribute('aria-expanded')).toBe('true');
  const link = document.querySelector<HTMLAnchorElement>('a[href="/"]')!;
  await click(link);
  expect(button('展开管理导航').getAttribute('aria-expanded')).toBe('false');
  expect(localStorage.getItem('nav-admin-sidebar-open')).toBe('false');
});

it('退出期间禁用重复操作，失败提示后可重试', async () => {
  let reject!: (error: Error) => void;
  mocks.logout.mockImplementationOnce(
    () =>
      new Promise<void>((_, fail) => {
        reject = fail;
      }),
  );
  await setup();
  const logoutBtn = button('退出登录');
  await click(logoutBtn);
  expect(logoutBtn.disabled).toBe(true);
  await click(logoutBtn);
  expect(mocks.logout).toHaveBeenCalledOnce();
  await act(async () => reject(new Error('network')));
  expect(document.body.textContent).toContain('退出登录失败，请重试');
  expect(logoutBtn.disabled).toBe(false);
  await click(logoutBtn);
  expect(mocks.logout).toHaveBeenCalledTimes(2);
});
