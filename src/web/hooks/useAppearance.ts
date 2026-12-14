import {
  applyAppearanceToDocument,
  clampBgBlur,
  clampBgOverlayOpacity,
  deriveCustomPaletteTokens,
  normalizeHexColor,
  resolveTheme,
  type Palette,
  type ResolvedTheme,
  type Theme,
  type ViewDensity,
} from '@shared';
import { atom, useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useLayoutEffect } from 'react';

import {
  adminSidebarOpenAtom,
  bgBlurAtom,
  bgOverlayOpacityAtom,
  customPaletteColorAtom,
  frontSidebarOpenAtom,
  paletteAtom,
  settingsStateAtom,
  themeAtom,
  viewDensityAtom,
} from '@/features/settings/store';

const SYSTEM_THEME_QUERY = '(prefers-color-scheme: dark)';

export type AppearanceDraft = {
  theme: Theme;
  palette: Palette;
  customPaletteColor: string;
  density: ViewDensity;
  bgOverlayOpacity: number;
  bgBlur: number;
};

function readSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light';
  return window.matchMedia(SYSTEM_THEME_QUERY).matches ? 'dark' : 'light';
}

/** 校验并转义自定义背景图片 URL，防止非 HTTP(S) 协议或引号/括号破坏 CSS 变量。 */
function safeCssBackgroundUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const escaped = parsed.href.replace(/["\\\r\n\f]/g, (ch) => encodeURIComponent(ch));
    return `url("${escaped}")`;
  } catch {
    return null;
  }
}

const systemThemeAtom = atom<ResolvedTheme>(readSystemTheme());
const appearanceDraftAtom = atom<AppearanceDraft | null>(null);

const committedAppearanceAtom = atom<AppearanceDraft>((get) => ({
  theme: get(themeAtom),
  palette: get(paletteAtom),
  customPaletteColor: normalizeHexColor(get(customPaletteColorAtom)),
  density: get(viewDensityAtom),
  bgOverlayOpacity: clampBgOverlayOpacity(get(bgOverlayOpacityAtom)),
  bgBlur: clampBgBlur(get(bgBlurAtom)),
}));

const effectiveAppearanceAtom = atom((get) => {
  const committed = get(committedAppearanceAtom);
  const draft = get(appearanceDraftAtom);
  const effective = draft ?? committed;
  const systemTheme = get(systemThemeAtom);
  return {
    ...effective,
    systemTheme,
    resolvedTheme: resolveTheme(effective.theme, systemTheme === 'dark'),
  };
});

/** 立即持久化某项外观偏好；若设置页草稿处于激活态，同步更新草稿对应字段以消除双脑。 */
const setThemeImmediateAtom = atom(null, (get, set, next: Theme) => {
  set(themeAtom, next);
  const draft = get(appearanceDraftAtom);
  if (draft) set(appearanceDraftAtom, { ...draft, theme: next });
});

const setPaletteImmediateAtom = atom(null, (get, set, next: Palette) => {
  set(paletteAtom, next);
  const draft = get(appearanceDraftAtom);
  if (draft) set(appearanceDraftAtom, { ...draft, palette: next });
});

const setCustomPaletteColorImmediateAtom = atom(null, (get, set, raw: string) => {
  const next = normalizeHexColor(raw);
  set(customPaletteColorAtom, next);
  const draft = get(appearanceDraftAtom);
  if (draft) set(appearanceDraftAtom, { ...draft, customPaletteColor: next });
});

const setViewDensityImmediateAtom = atom(null, (get, set, next: ViewDensity) => {
  set(viewDensityAtom, next);
  const draft = get(appearanceDraftAtom);
  if (draft) set(appearanceDraftAtom, { ...draft, density: next });
});

const setBgOverlayOpacityImmediateAtom = atom(null, (get, set, raw: number) => {
  const next = clampBgOverlayOpacity(raw);
  set(bgOverlayOpacityAtom, next);
  const draft = get(appearanceDraftAtom);
  if (draft) set(appearanceDraftAtom, { ...draft, bgOverlayOpacity: next });
});

const setBgBlurImmediateAtom = atom(null, (get, set, raw: number) => {
  const next = clampBgBlur(raw);
  set(bgBlurAtom, next);
  const draft = get(appearanceDraftAtom);
  if (draft) set(appearanceDraftAtom, { ...draft, bgBlur: next });
});

const updateAppearanceDraftAtom = atom(null, (get, set, patch: Partial<AppearanceDraft>) => {
  const base = get(appearanceDraftAtom) ?? get(committedAppearanceAtom);
  const next: AppearanceDraft = {
    theme: patch.theme ?? base.theme,
    palette: patch.palette ?? base.palette,
    customPaletteColor:
      patch.customPaletteColor !== undefined
        ? normalizeHexColor(patch.customPaletteColor)
        : base.customPaletteColor,
    density: patch.density ?? base.density,
    bgOverlayOpacity:
      patch.bgOverlayOpacity !== undefined
        ? clampBgOverlayOpacity(patch.bgOverlayOpacity)
        : base.bgOverlayOpacity,
    bgBlur: patch.bgBlur !== undefined ? clampBgBlur(patch.bgBlur) : base.bgBlur,
  };
  set(appearanceDraftAtom, next);
});

const commitAppearanceDraftAtom = atom(null, (get, set) => {
  const draft = get(appearanceDraftAtom);
  if (!draft) return;
  set(themeAtom, draft.theme);
  set(paletteAtom, draft.palette);
  set(customPaletteColorAtom, normalizeHexColor(draft.customPaletteColor));
  set(viewDensityAtom, draft.density);
  set(bgOverlayOpacityAtom, clampBgOverlayOpacity(draft.bgOverlayOpacity));
  set(bgBlurAtom, clampBgBlur(draft.bgBlur));
  set(appearanceDraftAtom, null);
});

const discardAppearanceDraftAtom = atom(null, (_get, set) => {
  set(appearanceDraftAtom, null);
});

/**
 * 根布局唯一 DOM 同步适配器：收敛系统主题监听、根元素配色/变量/图标同步及壁纸变量同步。
 * 状态与监听生命周期完全绑定于根组件与 Jotai store，无任何跨实例模块级全局锁。
 */
export function useAppearanceDomSync({ showWallpaper = true }: { showWallpaper?: boolean } = {}) {
  const effective = useAtomValue(effectiveAppearanceAtom);
  const { settings } = useAtomValue(settingsStateAtom);
  const setSystemTheme = useSetAtom(systemThemeAtom);

  useLayoutEffect(() => {
    applyAppearanceToDocument(
      {
        root: document.documentElement,
        colorSchemeMeta: document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]'),
        favicon: document.querySelector<HTMLLinkElement>('#site-favicon'),
      },
      {
        preference: effective.theme,
        resolvedTheme: effective.resolvedTheme,
        palette: effective.palette,
        customTokens:
          effective.palette === 'custom'
            ? deriveCustomPaletteTokens(effective.customPaletteColor)
            : null,
        bgOverlayOpacity: effective.bgOverlayOpacity,
        bgBlur: effective.bgBlur,
      },
    );
  }, [
    effective.theme,
    effective.resolvedTheme,
    effective.palette,
    effective.customPaletteColor,
    effective.bgOverlayOpacity,
    effective.bgBlur,
  ]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    const cssUrl =
      showWallpaper && settings?.backgroundImageEnabled
        ? safeCssBackgroundUrl(settings.backgroundImageUrl)
        : null;
    if (cssUrl) {
      root.style.setProperty('--bg-image', cssUrl);
      root.classList.add('has-background');
    } else {
      root.style.removeProperty('--bg-image');
      root.classList.remove('has-background');
    }
    return () => {
      root.style.removeProperty('--bg-image');
      root.classList.remove('has-background');
    };
  }, [showWallpaper, settings?.backgroundImageEnabled, settings?.backgroundImageUrl]);

  useEffect(() => {
    const media =
      typeof window.matchMedia === 'function' ? window.matchMedia(SYSTEM_THEME_QUERY) : null;
    if (!media) return;
    const update = () => setSystemTheme(media.matches ? 'dark' : 'light');
    update();
    media.addEventListener('change', update);
    return () => {
      media.removeEventListener('change', update);
    };
  }, [setSystemTheme]);
}

/** 根级 DOM 同步适配器的声明式包装组件，便于在根布局及集成测试中统一挂载。 */
export function AppearanceDomSync({ showWallpaper = true }: { showWallpaper?: boolean }) {
  useAppearanceDomSync({ showWallpaper });
  return null;
}

/** 主题偏好订阅与即时写入（纯状态读写，不触发 DOM 覆写副作用）。 */
export function useTheme() {
  const effective = useAtomValue(effectiveAppearanceAtom);
  const setTheme = useSetAtom(setThemeImmediateAtom);
  return {
    theme: effective.theme,
    resolvedTheme: effective.resolvedTheme,
    systemTheme: effective.systemTheme,
    setTheme,
  };
}

/**
 * 外观偏好（主题色、自定义配色、视图密度、壁纸遮罩与模糊度、前后台桌面侧栏折叠态）：
 * 纯状态读写，所有即时写入均自动协调激活中的设置页预览草稿。
 */
export function useAppearance() {
  const effective = useAtomValue(effectiveAppearanceAtom);
  const setPalette = useSetAtom(setPaletteImmediateAtom);
  const setCustomPaletteColor = useSetAtom(setCustomPaletteColorImmediateAtom);
  const setDensity = useSetAtom(setViewDensityImmediateAtom);
  const setBgOverlayOpacity = useSetAtom(setBgOverlayOpacityImmediateAtom);
  const setBgBlur = useSetAtom(setBgBlurImmediateAtom);
  const frontSidebarOpen = useAtomValue(frontSidebarOpenAtom);
  const setFrontSidebarOpen = useSetAtom(frontSidebarOpenAtom);
  const adminSidebarOpen = useAtomValue(adminSidebarOpenAtom);
  const setAdminSidebarOpen = useSetAtom(adminSidebarOpenAtom);

  return {
    palette: effective.palette,
    setPalette,
    customPaletteColor: effective.customPaletteColor,
    setCustomPaletteColor,
    density: effective.density,
    setDensity,
    bgOverlayOpacity: effective.bgOverlayOpacity,
    setBgOverlayOpacity,
    bgBlur: effective.bgBlur,
    setBgBlur,
    frontSidebarOpen,
    setFrontSidebarOpen,
    adminSidebarOpen,
    setAdminSidebarOpen,
  };
}

/** 后台设置页专用草稿事务：更新即经根级适配器预览，卸载时自动丢弃未保存字段。 */
export function useAppearanceDraft() {
  const committed = useAtomValue(committedAppearanceAtom);
  const draftState = useAtomValue(appearanceDraftAtom);
  const systemTheme = useAtomValue(systemThemeAtom);
  const updateDraft = useSetAtom(updateAppearanceDraftAtom);
  const commitDraft = useSetAtom(commitAppearanceDraftAtom);
  const resetDraft = useSetAtom(discardAppearanceDraftAtom);

  useEffect(() => {
    return () => {
      resetDraft();
    };
  }, [resetDraft]);

  const draft = draftState ?? committed;
  const dirty =
    draft.theme !== committed.theme ||
    draft.palette !== committed.palette ||
    draft.customPaletteColor !== committed.customPaletteColor ||
    draft.density !== committed.density ||
    draft.bgOverlayOpacity !== committed.bgOverlayOpacity ||
    draft.bgBlur !== committed.bgBlur;

  return {
    draft,
    committed,
    dirty,
    resolvedTheme: resolveTheme(draft.theme, systemTheme === 'dark'),
    updateDraft,
    commitDraft,
    resetDraft,
  };
}
