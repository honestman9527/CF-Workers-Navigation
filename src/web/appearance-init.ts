import { applyAppearanceToDocument, resolveInitialAppearance } from '@shared/theme';

try {
  const prefersDark = Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  const snapshot = resolveInitialAppearance((key) => localStorage.getItem(key), prefersDark);
  applyAppearanceToDocument(
    {
      root: document.documentElement,
      colorSchemeMeta: document.querySelector('meta[name="color-scheme"]'),
      favicon: document.getElementById('site-favicon'),
    },
    snapshot,
  );
} catch {
  /* ignore storage or media query errors during initial paint */
}
