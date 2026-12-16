import type { Settings } from '@shared/api/types';

import {
  BG_BLUR_STORAGE_KEY,
  CUSTOM_PALETTE_COLOR_STORAGE_KEY,
  PALETTE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  VIEW_DENSITY_STORAGE_KEY,
} from '@shared';
import { createStore, Provider } from 'jotai';
import { act, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { SettingsTab } from '@/features/admin/SettingsTab';
import { AppearanceDomSync } from '@/hooks/useAppearance';
import { useSettings } from '@/hooks/useSettings';

import { fill, mount } from '../../render';

vi.mock('@/api/client', async () => {
  const { ApiError } = await import('@shared/api/client');
  return {
    api: {
      getSettings: vi.fn(),
      updateSettings: vi.fn(),
      getPublicSettings: vi.fn(),
      getAuthSessions: vi.fn(),
      revokeAuthSession: vi.fn(),
    },
    ApiError,
  };
});
vi.mock('@/features/auth/useAuthContext', () => ({
  useAuthContext: () => ({ logout: vi.fn() }),
}));
vi.mock('@/components/ui/toast', () => ({ pushToast: vi.fn() }));

const saved: Settings = {
  defaultCategoryVisibility: 'public',
  defaultBookmarkVisibility: 'public',
  faviconProxyUrl: 'https://icon.horse/icon/{domain}',
  faviconProxyEnabled: true,
  backgroundImageUrl: '',
  backgroundImageEnabled: false,
  defaultEngineId: 'google',
  searchEngines: [
    { id: 'google', name: 'Google', url: 'https://google.com/search?q={query}', builtin: true },
  ],
};

function clickLabel(container: HTMLElement, label: string) {
  const button = [...container.querySelectorAll<HTMLElement>('button, [role="radio"]')].find(
    (item) => item.textContent === label,
  );
  expect(button, label).toBeTruthy();
  return act(async () => button!.click());
}

async function changeById(container: HTMLElement, id: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!;
  await fill(input, value);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getSettings).mockResolvedValue(saved);
  vi.mocked(api.getAuthSessions).mockResolvedValue([]);
});

async function renderSettings() {
  const store = createStore();
  let setMounted!: (value: boolean) => void;
  let publicSettings: ReturnType<typeof useSettings>['settings'] | undefined;

  function PublicProbe() {
    publicSettings = useSettings().settings;
    return null;
  }

  function Host() {
    const [mounted, updateMounted] = useState(true);
    setMounted = updateMounted;
    return (
      <Provider store={store}>
        <AppearanceDomSync showWallpaper={false} />
        <PublicProbe />
        {mounted ? <SettingsTab /> : null}
      </Provider>
    );
  }

  const app = await mount(<Host />);
  return {
    container: app.container,
    unmountTab: () => act(() => setMounted(false)),
    getPublicSettings: () => publicSettings,
  };
}

it('跨标签保留草稿，撤销恢复所有已保存值', async () => {
  const { container } = await renderSettings();
  await changeById(container, 'background-url', 'https://example.com/new.jpg');
  await clickLabel(container, '网站图标');
  await clickLabel(container, '自定义');
  await clickLabel(container, '外观');
  expect(container.querySelector<HTMLInputElement>('#background-url')!.value).toBe(
    'https://example.com/new.jpg',
  );
  await clickLabel(container, '撤销修改');
  expect(container.querySelector<HTMLInputElement>('#background-url')!.value).toBe('');
  await clickLabel(container, '网站图标');
  expect(container.querySelector<HTMLInputElement>('#favicon-url')!.value).toBe(
    saved.faviconProxyUrl,
  );
  expect(api.getSettings).toHaveBeenCalledOnce();
});

it('保存失败保留草稿，重试保存更新快照和公开设置缓存', async () => {
  const { container, getPublicSettings } = await renderSettings();
  await changeById(container, 'background-url', 'https://example.com/new.jpg');
  vi.mocked(api.updateSettings).mockRejectedValueOnce(new Error('保存失败'));
  await clickLabel(container, '保存设置');
  expect(container.textContent).toContain('保存失败');
  expect(container.querySelector<HTMLInputElement>('#background-url')!.value).toBe(
    'https://example.com/new.jpg',
  );

  const updated = { ...saved, backgroundImageUrl: 'https://example.com/new.jpg' };
  vi.mocked(api.updateSettings).mockResolvedValue(updated);
  await clickLabel(container, '保存设置');
  expect(getPublicSettings()).toEqual({
    searchEngines: updated.searchEngines,
    defaultEngineId: updated.defaultEngineId,
    backgroundImageUrl: updated.backgroundImageUrl,
    backgroundImageEnabled: updated.backgroundImageEnabled,
  });
  expect(container.textContent).toContain('所有修改已保存');
  await changeById(container, 'background-url', 'https://example.com/other.jpg');
  await clickLabel(container, '撤销修改');
  expect(container.querySelector<HTMLInputElement>('#background-url')!.value).toBe(
    updated.backgroundImageUrl,
  );
});

it('加载失败显示重试并能恢复表单', async () => {
  vi.mocked(api.getSettings).mockRejectedValueOnce(new Error('加载失败'));
  const { container } = await renderSettings();
  expect(container.textContent).toContain('加载失败');
  await clickLabel(container, '重试');
  expect(container.querySelector('#background-url')).not.toBeNull();
});

it('保存时切换到无效字段所在标签页', async () => {
  const { container } = await renderSettings();
  await changeById(container, 'background-url', 'bad-url');
  await clickLabel(container, '搜索引擎');
  await clickLabel(container, '保存设置');
  expect(container.querySelector('#background-url')?.getAttribute('aria-invalid')).toBe('true');
  expect(api.updateSettings).not.toHaveBeenCalled();
});

it('默认权限参与设置草稿和保存，且不泄漏到公开设置', async () => {
  const { container, getPublicSettings } = await renderSettings();
  await clickLabel(container, '访问与隐私');
  const selectPrivate = () =>
    container.querySelector<HTMLElement>('[aria-label="新网站默认权限"] [id$="-private"]')!;
  await act(() => selectPrivate().click());
  await clickLabel(container, '外观');
  await clickLabel(container, '访问与隐私');
  expect((selectPrivate() as HTMLInputElement).checked).toBe(true);
  await clickLabel(container, '撤销修改');
  expect((selectPrivate() as HTMLInputElement).checked).toBe(false);
  await act(() => selectPrivate().click());
  vi.mocked(api.updateSettings).mockResolvedValue({
    ...saved,
    defaultBookmarkVisibility: 'private',
  });
  await clickLabel(container, '保存设置');
  expect(api.updateSettings).toHaveBeenCalledWith(
    expect.objectContaining({ defaultBookmarkVisibility: 'private' }),
  );
  expect(getPublicSettings()).not.toHaveProperty('defaultBookmarkVisibility');
});

it('本机外观偏好支持实时预览、撤销或卸载回滚，仅保存本机修改时不请求服务端', async () => {
  const { container, unmountTab } = await renderSettings();
  expect(container.textContent).toContain('所有修改已保存');

  await clickLabel(container, '深色');
  await clickLabel(container, '翡翠森语');
  await clickLabel(container, '图标视图');
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(document.documentElement.dataset.palette).toBe('emerald');
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  expect(localStorage.getItem(PALETTE_STORAGE_KEY)).toBeNull();
  expect(container.textContent).toContain('有未保存修改');

  await clickLabel(container, '撤销修改');
  expect(document.documentElement.classList.contains('dark')).toBe(false);
  expect(document.documentElement.dataset.palette).toBe('indigo');
  expect(container.textContent).toContain('所有修改已保存');

  await clickLabel(container, '深色');
  await clickLabel(container, '翡翠森语');
  await clickLabel(container, '图标视图');
  await clickLabel(container, '保存设置');
  expect(api.updateSettings).not.toHaveBeenCalled();
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  expect(localStorage.getItem(PALETTE_STORAGE_KEY)).toBe('emerald');
  expect(localStorage.getItem(VIEW_DENSITY_STORAGE_KEY)).toBe('compact');

  await clickLabel(container, '浅色');
  await clickLabel(container, '暖珀微光');
  expect(document.documentElement.classList.contains('light')).toBe(true);
  expect(document.documentElement.dataset.palette).toBe('amber');
  await unmountTab();
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(document.documentElement.dataset.palette).toBe('emerald');
});

it('同时修改服务端与本机偏好且服务端保存失败时，不提前持久化本机偏好', async () => {
  const { container } = await renderSettings();
  await changeById(container, 'background-url', 'https://example.com/bg.jpg');
  await clickLabel(container, '翡翠森语');
  vi.mocked(api.updateSettings).mockRejectedValueOnce(new Error('保存失败'));
  await clickLabel(container, '保存设置');
  expect(container.textContent).toContain('保存失败');
  expect(localStorage.getItem(PALETTE_STORAGE_KEY)).toBeNull();
});

it('自定义配色方案与背景模糊程度支持实时预览、撤销回滚与保存持久化', async () => {
  const { container } = await renderSettings();

  await clickLabel(container, '自定义');
  expect(document.documentElement.dataset.palette).toBe('custom');
  await changeById(container, 'local-custom-palette-hex', '#ec4899');
  expect(document.documentElement.style.getPropertyValue('--custom-primary')).toBe('#ec4899');

  await changeById(container, 'local-bg-blur', '24');
  expect(document.documentElement.style.getPropertyValue('--bg-blur')).toBe('24px');
  expect(localStorage.getItem(BG_BLUR_STORAGE_KEY)).toBeNull();

  await clickLabel(container, '撤销修改');
  expect(document.documentElement.dataset.palette).toBe('indigo');
  expect(document.documentElement.style.getPropertyValue('--bg-blur')).toBe('12px');

  await clickLabel(container, '自定义');
  await changeById(container, 'local-custom-palette-hex', '#7c3aed');
  await changeById(container, 'local-bg-blur', '20');
  await clickLabel(container, '保存设置');
  expect(api.updateSettings).not.toHaveBeenCalled();
  expect(localStorage.getItem(PALETTE_STORAGE_KEY)).toBe('custom');
  expect(localStorage.getItem(CUSTOM_PALETTE_COLOR_STORAGE_KEY)).toBe('#7c3aed');
  expect(localStorage.getItem(BG_BLUR_STORAGE_KEY)).toBe('20');
});
