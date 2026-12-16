import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import babel from '@rolldown/plugin-babel';
import tailwindcss from '@tailwindcss/vite';
import react, { reactCompilerPreset } from '@vitejs/plugin-react';
import { build as viteBuild, defineConfig, type Plugin } from 'vite';

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.join(projectRoot, 'src/web');
const sharedRoot = path.join(projectRoot, 'src/shared');

/** 将复用 `@shared/theme` 的首屏防闪烁入口编译为自包含 IIFE 内联脚本。 */
export async function compileAppearanceInitScript(): Promise<string> {
  const result = await viteBuild({
    configFile: false,
    logLevel: 'silent',
    resolve: {
      alias: {
        '@shared': sharedRoot,
      },
    },
    build: {
      write: false,
      minify: true,
      target: 'es2023',
      lib: {
        entry: path.join(webRoot, 'appearance-init.ts'),
        formats: ['iife'],
        name: '__navAppearanceInit',
      },
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  for (const output of outputs) {
    if ('output' in output) {
      const chunk = output.output.find((item) => item.type === 'chunk');
      if (chunk && chunk.type === 'chunk') {
        return chunk.code.trim();
      }
    }
  }
  throw new Error('Failed to compile appearance init script');
}

function appearanceInitScript(): Plugin {
  let compiledScript: string | null = null;
  return {
    name: 'navigation-appearance-init',
    enforce: 'pre',
    async buildStart() {
      compiledScript = await compileAppearanceInitScript();
    },
    async transformIndexHtml() {
      const script = compiledScript ?? (await compileAppearanceInitScript());
      return [
        {
          tag: 'script',
          children: script,
          injectTo: 'head',
        },
      ];
    },
  };
}

function staticHeaders(): Plugin {
  return {
    name: 'navigation-static-headers',
    enforce: 'post',
    config(config) {
      // pnpm dev starts Wrangler alongside the watch build. Keep the initial
      // build available while Wrangler discovers assets and while rebuilding.
      if (config.build?.watch) return { build: { emptyOutDir: false } };
    },
    generateBundle(_options, bundle) {
      const html = bundle['index.html'];
      if (!html || html.type !== 'asset') throw new Error('Missing built index.html');
      const source = String(html.source);
      const assets = Object.keys(bundle).filter((name) => name.startsWith('assets/'));
      const buildId = createHash('sha256').update(source).digest('hex').slice(0, 16);
      const serviceWorker = readFileSync(path.join(webRoot, 'service-worker.js'), 'utf8')
        .replace('__NAV_BUILD__', buildId)
        .replace('__NAV_PRECACHE__', JSON.stringify(['/', ...assets.map((name) => `/${name}`)]));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: serviceWorker });
      const hashes = [
        ...source.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi),
      ].map((match) => `'sha256-${createHash('sha256').update(match[1]).digest('base64')}'`);
      const policy = [
        "default-src 'self'",
        `script-src 'self' ${hashes.join(' ')}`,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' https: http:",
        "font-src 'self'",
        "connect-src 'self'",
        "object-src 'none'",
        "base-uri 'none'",
        "frame-ancestors 'none'",
        "form-action 'self'",
      ].join('; ');
      this.emitFile({
        type: 'asset',
        fileName: '_headers',
        source: `/*\n  Content-Security-Policy: ${policy}\n  X-Content-Type-Options: nosniff\n  X-Frame-Options: DENY\n  Referrer-Policy: no-referrer\n  Permissions-Policy: camera=(), geolocation=(), microphone=(), focus-without-user-activation=()\n  Cross-Origin-Opener-Policy: same-origin-allow-popups\n  Cross-Origin-Resource-Policy: same-origin\n/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n/favicon.ico\n  Cache-Control: public, max-age=604800, stale-while-revalidate=2592000\n/hm-light.svg\n  Cache-Control: public, max-age=604800, stale-while-revalidate=2592000\n/hm-dark.svg\n  Cache-Control: public, max-age=604800, stale-while-revalidate=2592000\n/icons/*\n  Cache-Control: public, max-age=604800, stale-while-revalidate=2592000\n`,
      });
    },
  };
}

export default defineConfig({
  root: webRoot,
  publicDir: path.join(projectRoot, 'public'),
  plugins: [
    appearanceInitScript(),
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    staticHeaders(),
  ],
  resolve: {
    alias: {
      '@': webRoot,
      '@shared': sharedRoot,
    },
  },
  build: {
    outDir: path.join(projectRoot, 'dist/web'),
    emptyOutDir: true,
    rollupOptions: {
      output: {
        entryFileNames: 'assets/[name]-[hash].js',
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]',
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (!normalized.includes('/node_modules/')) return;
          if (normalized.includes('/@base-ui/react/')) {
            return 'vendor-base-ui';
          }
          if (
            normalized.includes('/react/') ||
            normalized.includes('/react-dom/') ||
            normalized.includes('/scheduler/')
          ) {
            return 'vendor-react';
          }
          if (normalized.includes('/@tanstack/react-router/')) {
            return 'vendor-router';
          }
          if (normalized.includes('/lucide-react/')) {
            return 'vendor-icons';
          }
        },
      },
    },
  },
});
