export type Theme = 'light' | 'dark' | 'system';
export type ResolvedTheme = Exclude<Theme, 'system'>;
export type ThemeStorageReader = (key: string) => string | null;

export const DEFAULT_THEME: Theme = 'light';
export const THEME_STORAGE_KEY = 'lacquer-shift-theme';
/** 旧主题存储 key：首次以新 key 写入时迁移，随后清理。 */
export const LEGACY_THEME_STORAGE_KEY = 'nav-theme';

export type PresetPalette = 'indigo' | 'emerald' | 'amber' | 'rose';
export type Palette = PresetPalette | 'custom';
export const DEFAULT_PALETTE: Palette = 'indigo';
export const PALETTE_STORAGE_KEY = 'nav-palette';
export const DEFAULT_CUSTOM_PALETTE_COLOR = '#0284c7';
export const CUSTOM_PALETTE_COLOR_STORAGE_KEY = 'nav-custom-palette-color';
export const CUSTOM_PALETTE_SWATCHES = [
  '#0284c7',
  '#7c3aed',
  '#0d9488',
  '#16a34a',
  '#ea580c',
  '#db2777',
] as const;

export type PaletteOption = {
  readonly id: PresetPalette;
  readonly label: string;
  readonly light: string;
  readonly dark: string;
};

export const PALETTE_OPTIONS: readonly PaletteOption[] = [
  { id: 'indigo', label: '靛蓝晴空', light: '#4f46e5', dark: '#818cf8' },
  { id: 'emerald', label: '翡翠森语', light: '#059669', dark: '#34d399' },
  { id: 'amber', label: '暖珀微光', light: '#d97706', dark: '#fbbf24' },
  { id: 'rose', label: '玫瑰暮霞', light: '#e11d48', dark: '#fb7185' },
] as const;

export type ViewDensity = 'comfortable' | 'compact';
export const DEFAULT_VIEW_DENSITY: ViewDensity = 'comfortable';
export const VIEW_DENSITY_STORAGE_KEY = 'nav-view-density';

export const DEFAULT_BG_OVERLAY_OPACITY = 0.72;
export const MIN_BG_OVERLAY_OPACITY = 0.25;
export const MAX_BG_OVERLAY_OPACITY = 0.95;
export const BG_OVERLAY_OPACITY_STORAGE_KEY = 'nav-bg-overlay-opacity';

export const DEFAULT_BG_BLUR = 12;
export const MIN_BG_BLUR = 0;
export const MAX_BG_BLUR = 32;
export const BG_BLUR_STORAGE_KEY = 'nav-bg-blur';

export const DEFAULT_FRONT_SIDEBAR_OPEN = true;
export const FRONT_SIDEBAR_STORAGE_KEY = 'nav-front-sidebar-open';
export const DEFAULT_ADMIN_SIDEBAR_OPEN = true;
export const ADMIN_SIDEBAR_STORAGE_KEY = 'nav-admin-sidebar-open';

const HEX_COLOR_RE = /^#?(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const DARK_SURFACE_HEX = '#0b0f19';

export function parseSidebarOpen(
  value: string | null | undefined,
  fallback = DEFAULT_FRONT_SIDEBAR_OPEN,
): boolean {
  if (value === 'false') return false;
  if (value === 'true') return true;
  return fallback;
}

export function isTheme(value: string | null | undefined): value is Theme {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function isPalette(value: string | null | undefined): value is Palette {
  return (
    value === 'indigo' ||
    value === 'emerald' ||
    value === 'amber' ||
    value === 'rose' ||
    value === 'custom'
  );
}

export function isViewDensity(value: string | null | undefined): value is ViewDensity {
  return value === 'comfortable' || value === 'compact';
}

export function isValidHexColor(value: string | null | undefined): boolean {
  if (!value) return false;
  return HEX_COLOR_RE.test(value.trim());
}

export function normalizeHexColor(
  value: string | null | undefined,
  fallback = DEFAULT_CUSTOM_PALETTE_COLOR,
): string {
  if (!value) return fallback;
  const trimmed = value.trim();
  if (!HEX_COLOR_RE.test(trimmed)) return fallback;
  const raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  const expanded =
    raw.length === 3
      ? raw
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : raw;
  return `#${expanded.toLowerCase()}`;
}

export function resolveCustomPaletteColor(read: ThemeStorageReader): string {
  return normalizeHexColor(read(CUSTOM_PALETTE_COLOR_STORAGE_KEY));
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = normalizeHexColor(hex);
  return [
    Number.parseInt(normalized.slice(1, 3), 16),
    Number.parseInt(normalized.slice(3, 5), 16),
    Number.parseInt(normalized.slice(5, 7), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clampByte = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${[clampByte(r), clampByte(g), clampByte(b)]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('')}`;
}

function mixHex(hexA: string, hexB: string, ratio: number): string {
  const [r1, g1, b1] = hexToRgb(hexA);
  const [r2, g2, b2] = hexToRgb(hexB);
  const t = Math.max(0, Math.min(1, ratio));
  return rgbToHex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t);
}

function relativeLuminance(hex: string): number {
  const linearize = (channel: number) => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export function contrastTextForHex(hex: string): '#ffffff' | '#0b0f19' {
  const whiteContrast = contrastRatio(hex, '#ffffff');
  const darkContrast = contrastRatio(hex, DARK_SURFACE_HEX);
  return darkContrast > whiteContrast ? DARK_SURFACE_HEX : '#ffffff';
}

export type CustomPaletteTokens = {
  lightPrimary: string;
  lightHover: string;
  lightForeground: '#ffffff' | '#0b0f19';
  darkPrimary: string;
  darkHover: string;
  darkForeground: '#ffffff' | '#0b0f19';
};

export function deriveCustomPaletteTokens(rawHex: string): CustomPaletteTokens {
  const base = normalizeHexColor(rawHex);
  const lightPrimary = base;
  const lightHover = mixHex(base, '#000000', 0.14);
  const lightForeground = contrastTextForHex(lightPrimary);

  let darkPrimary = base;
  for (let i = 0; i < 10 && contrastRatio(darkPrimary, DARK_SURFACE_HEX) < 4.5; i += 1) {
    darkPrimary = mixHex(darkPrimary, '#ffffff', 0.12);
  }
  const darkHover = mixHex(darkPrimary, '#000000', 0.12);
  const darkForeground = contrastTextForHex(darkPrimary);

  return {
    lightPrimary,
    lightHover,
    lightForeground,
    darkPrimary,
    darkHover,
    darkForeground,
  };
}

export function clampBgOverlayOpacity(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_BG_OVERLAY_OPACITY;
  const clamped = Math.min(MAX_BG_OVERLAY_OPACITY, Math.max(MIN_BG_OVERLAY_OPACITY, value));
  return Math.round(clamped * 100) / 100;
}

export function parseBgOverlayOpacity(value: string | null | undefined): number {
  if (value === null || value === undefined || value.trim() === '') {
    return DEFAULT_BG_OVERLAY_OPACITY;
  }
  const parsed = Number(value);
  return clampBgOverlayOpacity(parsed);
}

export function clampBgBlur(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_BG_BLUR;
  return Math.round(Math.min(MAX_BG_BLUR, Math.max(MIN_BG_BLUR, value)));
}

export function parseBgBlur(value: string | null | undefined): number {
  if (value === null || value === undefined || value.trim() === '') {
    return DEFAULT_BG_BLUR;
  }
  const parsed = Number(value);
  return clampBgBlur(parsed);
}

export function resolveTheme(theme: Theme, prefersDark: boolean): ResolvedTheme {
  if (theme === 'system') return prefersDark ? 'dark' : 'light';
  return theme;
}

export function resolveThemePreference(
  read: ThemeStorageReader,
  legacyKeys: readonly string[] = [],
): Theme {
  const current = read(THEME_STORAGE_KEY);
  if (isTheme(current)) return current;

  for (const key of legacyKeys) {
    const legacy = read(key);
    if (isTheme(legacy)) return legacy;
  }

  return DEFAULT_THEME;
}

export function resolvePalettePreference(read: ThemeStorageReader): Palette {
  const current = read(PALETTE_STORAGE_KEY);
  return isPalette(current) ? current : DEFAULT_PALETTE;
}

export type AppearanceSnapshot = {
  preference: Theme;
  resolvedTheme: ResolvedTheme;
  palette: Palette;
  customTokens: CustomPaletteTokens | null;
  bgOverlayOpacity: number;
  bgBlur: number;
};

export type AppearanceDomTarget = {
  root: {
    classList: { add: (...tokens: string[]) => void; remove: (...tokens: string[]) => void };
    dataset: Record<string, string | undefined>;
    style: {
      colorScheme: string;
      setProperty: (property: string, value: string) => void;
      removeProperty: (property: string) => unknown;
    };
  };
  colorSchemeMeta?: { setAttribute: (name: string, value: string) => void } | null;
  favicon?: { setAttribute: (name: string, value: string) => void } | null;
};

const CUSTOM_PALETTE_CSS_VARS = [
  '--custom-primary',
  '--custom-primary-hover',
  '--custom-primary-fg',
  '--custom-primary-dark',
  '--custom-primary-dark-hover',
  '--custom-primary-dark-fg',
] as const;

/** 从存储读取器与系统偏好解析完整的首屏外观快照。 */
export function resolveInitialAppearance(
  read: ThemeStorageReader,
  prefersDark: boolean,
): AppearanceSnapshot {
  const preference = resolveThemePreference(read, [LEGACY_THEME_STORAGE_KEY]);
  const resolvedTheme = resolveTheme(preference, prefersDark);
  const palette = resolvePalettePreference(read);
  const customTokens =
    palette === 'custom' ? deriveCustomPaletteTokens(resolveCustomPaletteColor(read)) : null;
  return {
    preference,
    resolvedTheme,
    palette,
    customTokens,
    bgOverlayOpacity: parseBgOverlayOpacity(read(BG_OVERLAY_OPACITY_STORAGE_KEY)),
    bgBlur: parseBgBlur(read(BG_BLUR_STORAGE_KEY)),
  };
}

/** 将外观快照幂等应用到文档根元素、color-scheme meta 与站点图标。首屏脚本与运行时共用。 */
export function applyAppearanceToDocument(
  target: AppearanceDomTarget,
  snapshot: AppearanceSnapshot,
) {
  const { root, colorSchemeMeta, favicon } = target;
  colorSchemeMeta?.setAttribute(
    'content',
    snapshot.preference === 'system' ? 'light dark' : snapshot.preference,
  );
  root.classList.remove('dark', 'light');
  root.classList.add(snapshot.resolvedTheme);
  root.style.colorScheme = snapshot.resolvedTheme;
  root.dataset.palette = snapshot.palette;
  if (snapshot.palette === 'custom' && snapshot.customTokens) {
    const tokens = snapshot.customTokens;
    root.style.setProperty('--custom-primary', tokens.lightPrimary);
    root.style.setProperty('--custom-primary-hover', tokens.lightHover);
    root.style.setProperty('--custom-primary-fg', tokens.lightForeground);
    root.style.setProperty('--custom-primary-dark', tokens.darkPrimary);
    root.style.setProperty('--custom-primary-dark-hover', tokens.darkHover);
    root.style.setProperty('--custom-primary-dark-fg', tokens.darkForeground);
  } else {
    for (const key of CUSTOM_PALETTE_CSS_VARS) {
      root.style.removeProperty(key);
    }
  }
  root.style.setProperty(
    '--bg-overlay-opacity',
    String(clampBgOverlayOpacity(snapshot.bgOverlayOpacity)),
  );
  root.style.setProperty('--bg-blur', `${clampBgBlur(snapshot.bgBlur)}px`);
  favicon?.setAttribute('href', `/hm-${snapshot.resolvedTheme}.svg?v=1`);
}
