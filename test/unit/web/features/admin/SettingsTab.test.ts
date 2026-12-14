import type { Settings } from '@shared/api/types';

import {
  BG_BLUR_STORAGE_KEY,
  CUSTOM_PALETTE_COLOR_STORAGE_KEY,
  PALETTE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  VIEW_DENSITY_STORAGE_KEY,
} from '@shared';
import { createStore, Provider } from 'jotai';
// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { SettingsTab } from '@/features/admin/SettingsTab';
import {
  bgBlurAtom,
  customPaletteColorAtom,
  paletteAtom,
  settingsStateAtom,
  themeAtom,
  viewDensityAtom,
} from '@/features/settings/store';
import { AppearanceDomSync } from '@/hooks/useAppearance';

vi.mock('@/api/client', () => ({
  api: { getSettings: vi.fn(), updateSettings: vi.fn() },
  ApiError: class extends Error {},
}));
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
let root: Root;
let container: HTMLDivElement;
let store: ReturnType<typeof createStore>;
async function click(label: string) {
  const button = [...container.querySelectorAll<HTMLElement>('button, [role="radio"]')].find(
    (item) => item.textContent === label,
  );
  expect(button, label).toBeTruthy();
  await act(async () => button!.click());
}
async function change(id: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`#${id}`)!;
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  localStorage.clear();
  document.documentElement.classList.remove('dark', 'light');
  delete document.documentElement.dataset.palette;
  document.documentElement.style.removeProperty('--bg-overlay-opacity');
  document.documentElement.style.removeProperty('--bg-blur');
  document.documentElement.style.removeProperty('--custom-primary');
  vi.mocked(api.getSettings).mockResolvedValue(saved);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  store = createStore();
});
afterEach(async () => {
  await act(() => root.unmount());
  container.remove();
});
async function render(mounted = true) {
  await act(async () =>
    root.render(
      createElement(
        Provider,
        { store },
        createElement(AppearanceDomSync, { showWallpaper: false }),
        mounted ? createElement(SettingsTab) : null,
      ),
    ),
  );
}
it('跨标签保留草稿，撤销恢复所有已保存值', async () => {
  await render();
  await change('background-url', 'https://example.com/new.jpg');
  await click('网站图标');
  await click('自定义');
  await click('外观');
  expect(container.querySelector<HTMLInputElement>('#background-url')!.value).toBe(
    'https://example.com/new.jpg',
  );
  await click('撤销修改');
  expect(container.querySelector<HTMLInputElement>('#background-url')!.value).toBe('');
  await click('网站图标');
  expect(container.querySelector<HTMLInputElement>('#favicon-url')!.value).toBe(
    saved.faviconProxyUrl,
  );
  expect(api.getSettings).toHaveBeenCalledOnce();
});
it('保存失败保留草稿，重试保存更新快照和共享缓存', async () => {
  await render();
  await change('background-url', 'https://example.com/new.jpg');
  vi.mocked(api.updateSettings).mockRejectedValueOnce(new Error('保存失败'));
  await click('保存设置');
  expect(container.textContent).toContain('保存失败');
  expect(container.querySelector<HTMLInputElement>('#background-url')!.value).toBe(
    'https://example.com/new.jpg',
  );
  const updated = { ...saved, backgroundImageUrl: 'https://example.com/new.jpg' };
  vi.mocked(api.updateSettings).mockResolvedValue(updated);
  await click('保存设置');
  expect(store.get(settingsStateAtom).settings).toEqual({
    searchEngines: updated.searchEngines,
    defaultEngineId: updated.defaultEngineId,
    backgroundImageUrl: updated.backgroundImageUrl,
    backgroundImageEnabled: updated.backgroundImageEnabled,
  });
  expect(container.textContent).toContain('所有修改已保存');
  await change('background-url', 'https://example.com/other.jpg');
  await click('撤销修改');
  expect(container.querySelector<HTMLInputElement>('#background-url')!.value).toBe(
    updated.backgroundImageUrl,
  );
});
it('加载失败显示重试并能恢复表单', async () => {
  vi.mocked(api.getSettings).mockRejectedValueOnce(new Error('加载失败'));
  await render();
  expect(container.textContent).toContain('加载失败');
  await click('重试');
  expect(container.querySelector('#background-url')).not.toBeNull();
});
it('保存时切换到无效字段所在标签页', async () => {
  await render();
  await change('background-url', 'bad-url');
  await click('搜索引擎');
  await click('保存设置');
  expect(container.querySelector('#background-url')?.getAttribute('aria-invalid')).toBe('true');
  expect(api.updateSettings).not.toHaveBeenCalled();
});

it('默认权限参与设置草稿和保存，且不进入公开缓存', async () => {
  await render();
  await click('访问与隐私');
  const selectPrivate = () =>
    container.querySelector<HTMLElement>('[aria-label="新网站默认权限"] [id$="-private"]')!;
  await act(() => selectPrivate().click());
  await click('外观');
  await click('访问与隐私');
  expect((selectPrivate() as HTMLInputElement).checked).toBe(true);
  await click('撤销修改');
  expect((selectPrivate() as HTMLInputElement).checked).toBe(false);
  await act(() => selectPrivate().click());
  vi.mocked(api.updateSettings).mockResolvedValue({
    ...saved,
    defaultBookmarkVisibility: 'private',
  });
  await click('保存设置');
  expect(api.updateSettings).toHaveBeenCalledWith(
    expect.objectContaining({ defaultBookmarkVisibility: 'private' }),
  );
  expect(store.get(settingsStateAtom).settings).not.toHaveProperty('defaultBookmarkVisibility');
});

it('本机外观偏好支持实时预览、撤销或卸载回滚，仅保存本机修改时不请求服务端', async () => {
  await render();
  expect(container.textContent).toContain('所有修改已保存');

  // 修改外观模式与主题色：仅实时预览 DOM，不提前写存储
  await click('深色');
  await click('翡翠森语');
  await click('图标视图');
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(document.documentElement.dataset.palette).toBe('emerald');
  expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  expect(localStorage.getItem(PALETTE_STORAGE_KEY)).toBeNull();
  expect(container.textContent).toContain('有未保存修改');

  // 撤销修改：回滚 DOM
  await click('撤销修改');
  expect(document.documentElement.classList.contains('dark')).toBe(false);
  expect(document.documentElement.dataset.palette).toBe('indigo');
  expect(container.textContent).toContain('所有修改已保存');

  // 仅保存本机修改：不调用 api.updateSettings，提交后持久化到 store 与 localStorage
  await click('深色');
  await click('翡翠森语');
  await click('图标视图');
  await click('保存设置');
  expect(api.updateSettings).not.toHaveBeenCalled();
  expect(store.get(themeAtom)).toBe('dark');
  expect(store.get(paletteAtom)).toBe('emerald');
  expect(store.get(viewDensityAtom)).toBe('compact');
  expect(localStorage.getItem(VIEW_DENSITY_STORAGE_KEY)).toBe('compact');

  // 未保存离开卸载时自动回滚 DOM 预览
  await click('浅色');
  await click('暖珀微光');
  expect(document.documentElement.classList.contains('light')).toBe(true);
  expect(document.documentElement.dataset.palette).toBe('amber');
  await render(false);
  expect(document.documentElement.classList.contains('dark')).toBe(true);
  expect(document.documentElement.dataset.palette).toBe('emerald');
});

it('同时修改服务端与本机偏好且服务端保存失败时，不提前持久化本机偏好', async () => {
  await render();
  await change('background-url', 'https://example.com/bg.jpg');
  await click('翡翠森语');
  vi.mocked(api.updateSettings).mockRejectedValueOnce(new Error('保存失败'));
  await click('保存设置');
  expect(container.textContent).toContain('保存失败');
  expect(store.get(paletteAtom)).toBe('indigo');
  expect(localStorage.getItem(PALETTE_STORAGE_KEY)).toBeNull();
});

it('自定义配色方案与背景模糊程度支持实时预览、撤销回滚与保存持久化', async () => {
  await render();

  // 切换到自定义配色并修改 Hex 与背景模糊滑块
  await click('自定义');
  expect(document.documentElement.dataset.palette).toBe('custom');
  await change('local-custom-palette-hex', '#ec4899');
  expect(document.documentElement.style.getPropertyValue('--custom-primary')).toBe('#ec4899');

  await change('local-bg-blur', '24');
  expect(document.documentElement.style.getPropertyValue('--bg-blur')).toBe('24px');
  expect(localStorage.getItem(BG_BLUR_STORAGE_KEY)).toBeNull();

  // 撤销恢复默认值
  await click('撤销修改');
  expect(document.documentElement.dataset.palette).toBe('indigo');
  expect(document.documentElement.style.getPropertyValue('--bg-blur')).toBe('12px');

  // 再次修改并保存，写入 store 与 localStorage
  await click('自定义');
  await change('local-custom-palette-hex', '#7c3aed');
  await change('local-bg-blur', '20');
  await click('保存设置');
  expect(api.updateSettings).not.toHaveBeenCalled();
  expect(store.get(paletteAtom)).toBe('custom');
  expect(store.get(customPaletteColorAtom)).toBe('#7c3aed');
  expect(store.get(bgBlurAtom)).toBe(20);
  expect(localStorage.getItem(CUSTOM_PALETTE_COLOR_STORAGE_KEY)).toBe('#7c3aed');
  expect(localStorage.getItem(BG_BLUR_STORAGE_KEY)).toBe('20');
});
