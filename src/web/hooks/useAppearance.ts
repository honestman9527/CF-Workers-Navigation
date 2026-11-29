import {
  clampBgBlur,
  clampBgOverlayOpacity,
  DEFAULT_BG_BLUR,
  DEFAULT_CUSTOM_PALETTE_COLOR,
  deriveCustomPaletteTokens,
  normalizeHexColor,
  type Palette,
} from '@shared';
import { useAtomValue, useSetAtom } from 'jotai';
import { useCallback, useEffect } from 'react';

import {
  bgBlurAtom,
  bgOverlayOpacityAtom,
  customPaletteColorAtom,
  frontSidebarOpenAtom,
  paletteAtom,
  viewDensityAtom,
} from '@nav/features/settings/store';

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

/**
 * 外观偏好（主题色、自定义配色、视图密度、壁纸遮罩与模糊度、前台桌面侧栏折叠态）：
 * 与 useTheme 解耦，避免影响仅关注明暗模式的现有测试与调用方。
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

  useEffect(() => {
    previewAppearance({
      palette,
      customPaletteColor,
      bgOverlayOpacity,
      bgBlur: bgBlur ?? DEFAULT_BG_BLUR,
    });
  }, [palette, customPaletteColor, bgOverlayOpacity, bgBlur]);

  useEffect(() => {
    document.documentElement.dataset.frontSidebar = frontSidebarOpen ? 'expanded' : 'collapsed';
  }, [frontSidebarOpen]);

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
