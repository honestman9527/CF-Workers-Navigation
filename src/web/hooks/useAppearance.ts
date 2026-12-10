import {
  clampBgBlur,
  clampBgOverlayOpacity,
  DEFAULT_BG_BLUR,
  DEFAULT_CUSTOM_PALETTE_COLOR,
  deriveCustomPaletteTokens,
  normalizeHexColor,
  type Palette,
} from '@shared';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import { useCallback, useEffect, useId, useLayoutEffect } from 'react';

import {
  bgBlurAtom,
  bgOverlayOpacityAtom,
  customPaletteColorAtom,
  frontSidebarOpenAtom,
  paletteAtom,
  viewDensityAtom,
} from '@/features/settings/store';

export type AppearancePreview = {
  palette: Palette;
  customPaletteColor: string;
  bgOverlayOpacity: number;
  bgBlur: number;
};

/** 设置页实时预览的未保存外观覆盖；为 null 时跟随持久化原子。 */
export const appearancePreviewAtom = atom<AppearancePreview | null>(null);

let activeAppearanceSyncOwner: string | null = null;

const CUSTOM_CSS_VARS = [
  '--custom-primary',
  '--custom-primary-hover',
  '--custom-primary-fg',
  '--custom-primary-dark',
  '--custom-primary-dark-hover',
  '--custom-primary-dark-fg',
] as const;

/** 将主题色、自定义主色、遮罩浓度与模糊度实时预览到 DOM，不写入本地存储。 */
export function previewAppearance({
  palette,
  customPaletteColor = DEFAULT_CUSTOM_PALETTE_COLOR,
  bgOverlayOpacity,
  bgBlur,
}: {
  palette: Palette;
  customPaletteColor?: string;
  bgOverlayOpacity: number;
  bgBlur?: number;
}) {
  const root = document.documentElement;
  root.dataset.palette = palette;
  if (palette === 'custom') {
    const tokens = deriveCustomPaletteTokens(customPaletteColor);
    root.style.setProperty('--custom-primary', tokens.lightPrimary);
    root.style.setProperty('--custom-primary-hover', tokens.lightHover);
    root.style.setProperty('--custom-primary-fg', tokens.lightForeground);
    root.style.setProperty('--custom-primary-dark', tokens.darkPrimary);
    root.style.setProperty('--custom-primary-dark-hover', tokens.darkHover);
    root.style.setProperty('--custom-primary-dark-fg', tokens.darkForeground);
  } else {
    for (const key of CUSTOM_CSS_VARS) {
      root.style.removeProperty(key);
    }
  }
  root.style.setProperty('--bg-overlay-opacity', String(clampBgOverlayOpacity(bgOverlayOpacity)));
  if (bgBlur !== undefined) {
    root.style.setProperty('--bg-blur', `${clampBgBlur(bgBlur)}px`);
  }
}

/** 自去重单例外观同步 Hook：仅首个挂载者写入根元素样式，优先应用设置页预览态。 */
export function useAppearanceEffect() {
  const ownerId = useId();
  const palette = useAtomValue(paletteAtom);
  const customPaletteColor = useAtomValue(customPaletteColorAtom);
  const bgOverlayOpacity = useAtomValue(bgOverlayOpacityAtom);
  const bgBlur = useAtomValue(bgBlurAtom);
  const preview = useAtomValue(appearancePreviewAtom);

  const effectivePalette = preview?.palette ?? palette;
  const effectiveCustomColor = preview?.customPaletteColor ?? customPaletteColor;
  const effectiveOverlay = preview?.bgOverlayOpacity ?? bgOverlayOpacity;
  const effectiveBlur = preview?.bgBlur ?? bgBlur ?? DEFAULT_BG_BLUR;

  useLayoutEffect(() => {
    if (activeAppearanceSyncOwner !== null && activeAppearanceSyncOwner !== ownerId) return;
    activeAppearanceSyncOwner = ownerId;
    previewAppearance({
      palette: effectivePalette,
      customPaletteColor: effectiveCustomColor,
      bgOverlayOpacity: effectiveOverlay,
      bgBlur: effectiveBlur,
    });
  }, [ownerId, effectivePalette, effectiveCustomColor, effectiveOverlay, effectiveBlur]);

  useEffect(() => {
    return () => {
      if (activeAppearanceSyncOwner === ownerId) {
        activeAppearanceSyncOwner = null;
      }
    };
  }, [ownerId]);
}

/**
 * 外观偏好（主题色、自定义配色、视图密度、壁纸遮罩与模糊度、前台桌面侧栏折叠态）：
 * 纯状态读写，不触发 DOM 覆写，避免多实例重挂干扰设置页实时预览。
 */
export function useAppearance() {
  const palette = useAtomValue(paletteAtom);
  const setPalette = useSetAtom(paletteAtom);
  const customPaletteColor = useAtomValue(customPaletteColorAtom);
  const setRawCustomPaletteColor = useSetAtom(customPaletteColorAtom);
  const density = useAtomValue(viewDensityAtom);
  const setDensity = useSetAtom(viewDensityAtom);
  const bgOverlayOpacity = useAtomValue(bgOverlayOpacityAtom);
  const setRawOverlayOpacity = useSetAtom(bgOverlayOpacityAtom);
  const bgBlur = useAtomValue(bgBlurAtom);
  const setRawBgBlur = useSetAtom(bgBlurAtom);
  const frontSidebarOpen = useAtomValue(frontSidebarOpenAtom);
  const setFrontSidebarOpen = useSetAtom(frontSidebarOpenAtom);

  const setCustomPaletteColor = useCallback(
    (value: string) => {
      setRawCustomPaletteColor(normalizeHexColor(value));
    },
    [setRawCustomPaletteColor],
  );

  const setBgOverlayOpacity = useCallback(
    (value: number) => {
      setRawOverlayOpacity(clampBgOverlayOpacity(value));
    },
    [setRawOverlayOpacity],
  );

  const setBgBlur = useCallback(
    (value: number) => {
      setRawBgBlur(clampBgBlur(value));
    },
    [setRawBgBlur],
  );

  return {
    palette,
    setPalette,
    customPaletteColor,
    setCustomPaletteColor,
    density,
    setDensity,
    bgOverlayOpacity,
    setBgOverlayOpacity,
    bgBlur,
    setBgBlur,
    frontSidebarOpen,
    setFrontSidebarOpen,
  };
}
