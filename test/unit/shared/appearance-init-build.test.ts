import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { build as viteBuild } from 'vite';
import { describe, expect, it } from 'vitest';

import {
  BG_BLUR_STORAGE_KEY,
  BG_OVERLAY_OPACITY_STORAGE_KEY,
  CUSTOM_PALETTE_COLOR_STORAGE_KEY,
  LEGACY_THEME_STORAGE_KEY,
  PALETTE_STORAGE_KEY,
  applyAppearanceToDocument,
  resolveInitialAppearance,
} from '@shared/theme';

import { compileAppearanceInitScript } from '../../../vite.web.config';

const projectRoot = fileURLToPath(new URL('../../../', import.meta.url));

function createSimulatedBrowser(storageData: Record<string, string>, prefersDark: boolean) {
  const classes = new Set<string>(['light']);
  const styles = new Map<string, string>();
  const dataset: Record<string, string> = {};
  const meta = {
    content: 'light dark',
    setAttribute(name: string, value: string) {
      if (name === 'content') this.content = value;
    },
  };
  const favicon = {
    href: '/hm-light.svg?v=1',
    setAttribute(name: string, value: string) {
      if (name === 'href') this.href = value;
    },
  };
  const root = {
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
  };
  const doc = {
    documentElement: root,
    querySelector: (selector: string) => (selector === 'meta[name="color-scheme"]' ? meta : null),
    getElementById: (id: string) => (id === 'site-favicon' ? favicon : null),
  };
  const storage = {
    getItem: (key: string) => storageData[key] ?? null,
  };
  const win = {
    matchMedia: (query: string) => ({
      matches: query === '(prefers-color-scheme: dark)' ? prefersDark : false,
    }),
  };
  return { classes, styles, dataset, meta, favicon, root, doc, storage, win };
}

describe('首屏外观初始化脚本构建期注入与 CSP 哈希一致性', () => {
  it('构建期生成的首屏脚本执行结果与共享运行时外观快照完全一致', async () => {
    const script = await compileAppearanceInitScript();
    expect(script.length).toBeGreaterThan(50);

    const cases: Array<{ storage: Record<string, string>; prefersDark: boolean }> = [
      {
        storage: {
          [LEGACY_THEME_STORAGE_KEY]: 'system',
          [PALETTE_STORAGE_KEY]: 'custom',
          [CUSTOM_PALETTE_COLOR_STORAGE_KEY]: '#1e1b4b',
          [BG_OVERLAY_OPACITY_STORAGE_KEY]: '0.55',
          [BG_BLUR_STORAGE_KEY]: '24',
        },
        prefersDark: true,
      },
      {
        storage: {
          [PALETTE_STORAGE_KEY]: 'rose',
          [BG_OVERLAY_OPACITY_STORAGE_KEY]: '99',
          [BG_BLUR_STORAGE_KEY]: '-5',
        },
        prefersDark: false,
      },
    ];

    for (const testCase of cases) {
      const fromScript = createSimulatedBrowser(testCase.storage, testCase.prefersDark);
      const runner = new Function('window', 'document', 'localStorage', script);
      runner(fromScript.win, fromScript.doc, fromScript.storage);

      const fromRuntime = createSimulatedBrowser(testCase.storage, testCase.prefersDark);
      const snapshot = resolveInitialAppearance(
        (key) => testCase.storage[key] ?? null,
        testCase.prefersDark,
      );
      applyAppearanceToDocument(
        {
          root: fromRuntime.root,
          colorSchemeMeta: fromRuntime.meta,
          favicon: fromRuntime.favicon,
        },
        snapshot,
      );

      expect([...fromScript.classes]).toEqual([...fromRuntime.classes]);
      expect(fromScript.root.style.colorScheme).toBe(fromRuntime.root.style.colorScheme);
      expect(fromScript.dataset).toEqual(fromRuntime.dataset);
      expect([...fromScript.styles.entries()]).toEqual([...fromRuntime.styles.entries()]);
      expect(fromScript.meta.content).toBe(fromRuntime.meta.content);
      expect(fromScript.favicon.href).toBe(fromRuntime.favicon.href);
    }
  });

  it('生产构建自动注入内联脚本并在 _headers 中生成精确匹配的 CSP SHA-256 哈希', async () => {
    const result = await viteBuild({
      configFile: path.join(projectRoot, 'vite.web.config.ts'),
      logLevel: 'silent',
      build: { write: false },
    });
    const outputs = Array.isArray(result) ? result : [result];
    const assets = outputs.flatMap((item) => ('output' in item ? item.output : []));
    const htmlAsset = assets.find(
      (item) => item.type === 'asset' && item.fileName === 'index.html',
    );
    const headersAsset = assets.find(
      (item) => item.type === 'asset' && item.fileName === '_headers',
    );
    const workerAsset = assets.find((item) => item.type === 'asset' && item.fileName === 'sw.js');
    expect(workerAsset?.type).toBe('asset');
    const serviceWorker = workerAsset?.type === 'asset' ? String(workerAsset.source) : '';
    expect(serviceWorker).not.toContain('__NAV_BUILD__');
    expect(serviceWorker).not.toContain('__NAV_PRECACHE__');
    for (const asset of assets.filter((item) => item.fileName.startsWith('assets/'))) {
      expect(serviceWorker).toContain(`/${asset.fileName}`);
    }
    expect(htmlAsset && htmlAsset.type === 'asset').toBe(true);
    expect(headersAsset && headersAsset.type === 'asset').toBe(true);

    const html = htmlAsset && htmlAsset.type === 'asset' ? String(htmlAsset.source) : '';
    const headers =
      headersAsset && headersAsset.type === 'asset' ? String(headersAsset.source) : '';
    const inlineScripts = [
      ...html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi),
    ].map((match) => match[1]);
    expect(inlineScripts).toHaveLength(1);
    const expectedHash = `'sha256-${createHash('sha256').update(inlineScripts[0]!).digest('base64')}'`;
    expect(headers).toContain(`script-src 'self' ${expectedHash}`);
  }, 30_000);
});
