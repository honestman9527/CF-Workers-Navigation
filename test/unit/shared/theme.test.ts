import { describe, expect, it } from 'vitest';

import {
  ADMIN_SIDEBAR_STORAGE_KEY,
  BG_BLUR_STORAGE_KEY,
  BG_OVERLAY_OPACITY_STORAGE_KEY,
  clampBgBlur,
  clampBgOverlayOpacity,
  contrastRatio,
  contrastTextForHex,
  CUSTOM_PALETTE_COLOR_STORAGE_KEY,
  DEFAULT_ADMIN_SIDEBAR_OPEN,
  DEFAULT_BG_BLUR,
  DEFAULT_BG_OVERLAY_OPACITY,
  DEFAULT_CUSTOM_PALETTE_COLOR,
  DEFAULT_FRONT_SIDEBAR_OPEN,
  DEFAULT_PALETTE,
  DEFAULT_THEME,
  DEFAULT_VIEW_DENSITY,
  deriveCustomPaletteTokens,
  FRONT_SIDEBAR_STORAGE_KEY,
  LEGACY_THEME_STORAGE_KEY,
  applyAppearanceToDocument,
  isPalette,
  isValidHexColor,
  isViewDensity,
  MAX_BG_BLUR,
  MAX_BG_OVERLAY_OPACITY,
  MIN_BG_BLUR,
  MIN_BG_OVERLAY_OPACITY,
  normalizeHexColor,
  PALETTE_OPTIONS,
  PALETTE_STORAGE_KEY,
  parseBgBlur,
  parseBgOverlayOpacity,
  parseSidebarOpen,
  resolveCustomPaletteColor,
  resolveInitialAppearance,
  resolvePalettePreference,
  resolveTheme,
  resolveThemePreference,
  THEME_STORAGE_KEY,
  type ThemeStorageReader,
} from '@shared/theme';

function reader(values: Record<string, string | undefined>): ThemeStorageReader {
  return (key) => values[key] ?? null;
}

describe('theme preference contract', () => {
  it('defaults to light', () => {
    expect(DEFAULT_THEME).toBe('light');
    expect(resolveThemePreference(reader({}))).toBe('light');
    expect(resolveThemePreference(reader({ [THEME_STORAGE_KEY]: 'system' }))).toBe('system');
  });

  it('prefers a valid canonical preference', () => {
    expect(
      resolveThemePreference(reader({ [THEME_STORAGE_KEY]: 'dark', 'nav-theme': 'light' }), [
        'nav-theme',
      ]),
    ).toBe('dark');
  });

  it('falls back through valid legacy preferences', () => {
    expect(resolveThemePreference(reader({ 'nav-theme': 'dark' }), ['nav-theme'])).toBe('dark');
    expect(resolveThemePreference(reader({ 'nav-theme': 'system' }), ['nav-theme'])).toBe('system');
  });

  it('resolves system preference from the operating system theme', () => {
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});

describe('appearance preference contract', () => {
  it('supports 4 palettes and falls back to indigo', () => {
    expect(DEFAULT_PALETTE).toBe('indigo');
    expect(PALETTE_OPTIONS.map((item) => item.id)).toEqual(['indigo', 'emerald', 'amber', 'rose']);
    expect(isPalette('emerald')).toBe(true);
    expect(isPalette('violet')).toBe(false);
    expect(resolvePalettePreference(reader({}))).toBe('indigo');
    expect(resolvePalettePreference(reader({ [PALETTE_STORAGE_KEY]: 'rose' }))).toBe('rose');
    expect(resolvePalettePreference(reader({ [PALETTE_STORAGE_KEY]: 'invalid' }))).toBe('indigo');
  });

  it('validates view density values', () => {
    expect(DEFAULT_VIEW_DENSITY).toBe('comfortable');
    expect(isViewDensity('comfortable')).toBe(true);
    expect(isViewDensity('compact')).toBe(true);
    expect(isViewDensity('dense')).toBe(false);
  });

  it('clamps and parses background overlay opacity within 25%–95%', () => {
    expect(DEFAULT_BG_OVERLAY_OPACITY).toBe(0.72);
    expect(clampBgOverlayOpacity(0.1)).toBe(MIN_BG_OVERLAY_OPACITY);
    expect(clampBgOverlayOpacity(1.2)).toBe(MAX_BG_OVERLAY_OPACITY);
    expect(clampBgOverlayOpacity(0.684)).toBe(0.68);
    expect(clampBgOverlayOpacity(Number.NaN)).toBe(DEFAULT_BG_OVERLAY_OPACITY);
    expect(parseBgOverlayOpacity(null)).toBe(DEFAULT_BG_OVERLAY_OPACITY);
    expect(parseBgOverlayOpacity('')).toBe(DEFAULT_BG_OVERLAY_OPACITY);
    expect(parseBgOverlayOpacity('0.5')).toBe(0.5);
    expect(parseBgOverlayOpacity('0.05')).toBe(MIN_BG_OVERLAY_OPACITY);
    expect(parseBgOverlayOpacity('99')).toBe(MAX_BG_OVERLAY_OPACITY);
  });

  it('parses front and admin sidebar open preferences with expanded default', () => {
    expect(DEFAULT_FRONT_SIDEBAR_OPEN).toBe(true);
    expect(FRONT_SIDEBAR_STORAGE_KEY).toBe('nav-front-sidebar-open');
    expect(DEFAULT_ADMIN_SIDEBAR_OPEN).toBe(true);
    expect(ADMIN_SIDEBAR_STORAGE_KEY).toBe('nav-admin-sidebar-open');
    expect(parseSidebarOpen(null)).toBe(true);
    expect(parseSidebarOpen('')).toBe(true);
    expect(parseSidebarOpen('invalid')).toBe(true);
    expect(parseSidebarOpen('true')).toBe(true);
    expect(parseSidebarOpen('false')).toBe(false);
  });

  it('supports custom palette hex normalization and accessible contrast derivation', () => {
    expect(isPalette('custom')).toBe(true);
    expect(resolvePalettePreference(reader({ [PALETTE_STORAGE_KEY]: 'custom' }))).toBe('custom');
    expect(isValidHexColor('#abc')).toBe(true);
    expect(isValidHexColor('12ab34')).toBe(true);
    expect(isValidHexColor('zzzzzz')).toBe(false);
    expect(normalizeHexColor(' #F0A ')).toBe('#ff00aa');
    expect(normalizeHexColor('invalid')).toBe(DEFAULT_CUSTOM_PALETTE_COLOR);
    expect(
      resolveCustomPaletteColor(reader({ [CUSTOM_PALETTE_COLOR_STORAGE_KEY]: '#0ea5e9' })),
    ).toBe('#0ea5e9');
    expect(contrastTextForHex('#fde047')).toBe('#0b0f19');
    expect(contrastTextForHex('#312e81')).toBe('#ffffff');

    const darkInputTokens = deriveCustomPaletteTokens('#1e1b4b');
    expect(contrastRatio(darkInputTokens.darkPrimary, '#0b0f19')).toBeGreaterThanOrEqual(4.5);
    expect(
      contrastRatio(darkInputTokens.lightPrimary, darkInputTokens.lightForeground),
    ).toBeGreaterThanOrEqual(4.5);
  });

  it('clamps and parses background blur within 0–32px', () => {
    expect(DEFAULT_BG_BLUR).toBe(12);
    expect(BG_BLUR_STORAGE_KEY).toBe('nav-bg-blur');
    expect(clampBgBlur(-5)).toBe(MIN_BG_BLUR);
    expect(clampBgBlur(80)).toBe(MAX_BG_BLUR);
    expect(clampBgBlur(15.6)).toBe(16);
    expect(clampBgBlur(Number.NaN)).toBe(DEFAULT_BG_BLUR);
    expect(parseBgBlur(null)).toBe(DEFAULT_BG_BLUR);
    expect(parseBgBlur('')).toBe(DEFAULT_BG_BLUR);
    expect(parseBgBlur('24')).toBe(24);
    expect(parseBgBlur('99')).toBe(MAX_BG_BLUR);
  });

  it('从存储快照解析首屏外观并幂等应用到文档根元素（含自定义色变量清理）', () => {
    expect(LEGACY_THEME_STORAGE_KEY).toBe('nav-theme');

    const customSnapshot = resolveInitialAppearance(
      reader({
        [LEGACY_THEME_STORAGE_KEY]: 'system',
        [PALETTE_STORAGE_KEY]: 'custom',
        [CUSTOM_PALETTE_COLOR_STORAGE_KEY]: '#1e1b4b',
        [BG_OVERLAY_OPACITY_STORAGE_KEY]: '0.5',
        [BG_BLUR_STORAGE_KEY]: '20',
      }),
      true,
    );
    expect(customSnapshot.preference).toBe('system');
    expect(customSnapshot.resolvedTheme).toBe('dark');
    expect(customSnapshot.palette).toBe('custom');
    expect(customSnapshot.bgOverlayOpacity).toBe(0.5);
    expect(customSnapshot.bgBlur).toBe(20);
    expect(customSnapshot.customTokens?.lightPrimary).toBe('#1e1b4b');
    expect(
      contrastRatio(customSnapshot.customTokens!.darkPrimary, '#0b0f19'),
    ).toBeGreaterThanOrEqual(4.5);

    const classes = new Set<string>(['light']);
    const styles = new Map<string, string>();
    const dataset: Record<string, string> = {};
    const meta = { content: '' };
    const favicon = { href: '' };
    const target = {
      root: {
        classList: {
          add: (...items: string[]) => items.forEach((c) => classes.add(c)),
          remove: (...items: string[]) => items.forEach((c) => classes.delete(c)),
        },
        dataset,
        style: {
          colorScheme: '',
          setProperty: (key: string, value: string) => {
            styles.set(key, value);
          },
          removeProperty: (key: string) => {
            styles.delete(key);
          },
        },
      },
      colorSchemeMeta: {
        setAttribute: (_name: string, value: string) => {
          meta.content = value;
        },
      },
      favicon: {
        setAttribute: (_name: string, value: string) => {
          favicon.href = value;
        },
      },
    };

    applyAppearanceToDocument(target, customSnapshot);
    expect([...classes]).toEqual(['dark']);
    expect(target.root.style.colorScheme).toBe('dark');
    expect(meta.content).toBe('light dark');
    expect(favicon.href).toBe('/hm-dark.svg?v=1');
    expect(dataset.palette).toBe('custom');
    expect(styles.get('--custom-primary')).toBe('#1e1b4b');
    expect(styles.get('--bg-overlay-opacity')).toBe('0.5');
    expect(styles.get('--bg-blur')).toBe('20px');

    const presetSnapshot = resolveInitialAppearance(
      reader({ [THEME_STORAGE_KEY]: 'light', [PALETTE_STORAGE_KEY]: 'emerald' }),
      false,
    );
    applyAppearanceToDocument(target, presetSnapshot);
    expect([...classes]).toEqual(['light']);
    expect(meta.content).toBe('light');
    expect(favicon.href).toBe('/hm-light.svg?v=1');
    expect(dataset.palette).toBe('emerald');
    expect(styles.has('--custom-primary')).toBe(false);
    expect(styles.get('--bg-overlay-opacity')).toBe('0.72');
    expect(styles.get('--bg-blur')).toBe('12px');
  });
});
