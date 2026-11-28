import { clampBgOverlayOpacity, type Palette } from '@shared';
import { useAtomValue, useSetAtom } from 'jotai';
import { useCallback, useEffect } from 'react';

import {
  bgOverlayOpacityAtom,
  frontSidebarOpenAtom,
  paletteAtom,
  viewDensityAtom,
} from '@nav/features/settings/store';

/** 仅将主题色与遮罩浓度实时预览到 DOM，不写入本地存储。 */
export function previewAppearance({
  palette,
  bgOverlayOpacity,
}: {
  palette: Palette;
  bgOverlayOpacity: number;
}) {
  const root = document.documentElement;
  root.dataset.palette = palette;
  root.style.setProperty('--bg-overlay-opacity', String(clampBgOverlayOpacity(bgOverlayOpacity)));
}

/**
 * 外观偏好（主题色、书签视图密度、壁纸遮罩浓度、前台桌面侧栏折叠态）：
 * 与 useTheme 解耦，避免影响仅关注明暗模式的现有测试与调用方。
 */
export function useAppearance() {
  const palette = useAtomValue(paletteAtom);
  const setPalette = useSetAtom(paletteAtom);
  const density = useAtomValue(viewDensityAtom);
  const setDensity = useSetAtom(viewDensityAtom);
  const bgOverlayOpacity = useAtomValue(bgOverlayOpacityAtom);
  const setRawOverlayOpacity = useSetAtom(bgOverlayOpacityAtom);
  const frontSidebarOpen = useAtomValue(frontSidebarOpenAtom);
  const setFrontSidebarOpen = useSetAtom(frontSidebarOpenAtom);

  const setBgOverlayOpacity = useCallback(
    (value: number) => {
      setRawOverlayOpacity(clampBgOverlayOpacity(value));
    },
    [setRawOverlayOpacity],
  );

  useEffect(() => {
    previewAppearance({ palette, bgOverlayOpacity });
  }, [palette, bgOverlayOpacity]);

  useEffect(() => {
    document.documentElement.dataset.frontSidebar = frontSidebarOpen ? 'expanded' : 'collapsed';
  }, [frontSidebarOpen]);

  return {
    palette,
    setPalette,
    density,
    setDensity,
    bgOverlayOpacity,
    setBgOverlayOpacity,
    frontSidebarOpen,
    setFrontSidebarOpen,
  };
}
