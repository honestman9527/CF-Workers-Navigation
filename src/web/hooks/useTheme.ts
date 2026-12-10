import type { ResolvedTheme, Theme } from '@shared';

import { resolveTheme } from '@shared';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useId, useLayoutEffect } from 'react';

import { themeAtom } from '@/features/settings/store';

const SYSTEM_THEME_QUERY = '(prefers-color-scheme: dark)';

export function readSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light';
  return window.matchMedia(SYSTEM_THEME_QUERY).matches ? 'dark' : 'light';
}

export const systemThemeAtom = atom<ResolvedTheme>(readSystemTheme());
/** 设置页实时预览的未保存主题覆盖；为 null 时跟随持久化 themeAtom。 */
export const themePreviewAtom = atom<Theme | null>(null);

let activeThemeSyncOwner: string | null = null;

function applyTheme(preference: Theme, resolved: ResolvedTheme) {
  const root = document.documentElement;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta) {
    meta.content = preference === 'system' ? 'light dark' : preference;
  }
  root.classList.remove('dark', 'light');
  root.classList.add(resolved);
  root.style.colorScheme = resolved;
  document
    .querySelector<HTMLLinkElement>('#site-favicon')
    ?.setAttribute('href', `/hm-${resolved}.svg?v=1`);
}

/** 仅将明暗主题偏好实时预览到 DOM，不写入本地存储。 */
export function previewTheme(preference: Theme, systemDark?: boolean) {
  const dark = systemDark ?? readSystemTheme() === 'dark';
  applyTheme(preference, resolveTheme(preference, dark));
}

/**
 * 自去重单例主题同步 Hook：挂载在根布局及独立页面壳层；
 * 同一页面仅首个挂载者持有 matchMedia 监听与 DOM 写入权，并优先应用设置页预览态。
 */
export function useThemeEffect() {
  const ownerId = useId();
  const theme = useAtomValue(themeAtom);
  const preview = useAtomValue(themePreviewAtom);
  const systemTheme = useAtomValue(systemThemeAtom);
  const setSystemTheme = useSetAtom(systemThemeAtom);

  const effectiveTheme = preview ?? theme;
  const resolvedTheme = resolveTheme(effectiveTheme, systemTheme === 'dark');

  useLayoutEffect(() => {
    if (activeThemeSyncOwner !== null && activeThemeSyncOwner !== ownerId) return;
    activeThemeSyncOwner = ownerId;
    applyTheme(effectiveTheme, resolvedTheme);
  }, [ownerId, effectiveTheme, resolvedTheme]);

  useEffect(() => {
    if (activeThemeSyncOwner !== ownerId) return;
    const media =
      typeof window.matchMedia === 'function' ? window.matchMedia(SYSTEM_THEME_QUERY) : null;
    const update = () => setSystemTheme(media?.matches ? 'dark' : 'light');
    if (media) {
      update();
      media.addEventListener('change', update);
    }
    return () => {
      media?.removeEventListener('change', update);
      if (activeThemeSyncOwner === ownerId) {
        activeThemeSyncOwner = null;
      }
    };
  }, [ownerId, setSystemTheme]);
}

/** 主题偏好订阅（纯状态读取，无 DOM 写入副作用，避免子组件重挂冲掉设置页实时预览）。 */
export function useTheme() {
  const theme = useAtomValue(themeAtom);
  const preview = useAtomValue(themePreviewAtom);
  const setTheme = useSetAtom(themeAtom);
  const systemTheme = useAtomValue(systemThemeAtom);
  const resolvedTheme = resolveTheme(preview ?? theme, systemTheme === 'dark');

  return {
    theme,
    resolvedTheme,
    systemTheme,
    setTheme,
  };
}
