import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const stylesCss = readFileSync(
  fileURLToPath(new URL('../../../src/web/styles.css', import.meta.url)),
  'utf8',
);

/** 提取 CSS 中所有 @starting-style 块的祖先块栈，用于校验是否位于顶层或仅在 @media 内部。 */
function inspectStartingStyleContexts(css: string) {
  const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const stack: string[] = [];
  const contexts: Array<{ ancestors: string[]; body: string }> = [];
  let token = '';

  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === '{') {
      const prelude = token.trim();
      token = '';
      if (prelude === '@starting-style') {
        const start = i + 1;
        let depth = 1;
        while (i + 1 < cleaned.length && depth > 0) {
          i += 1;
          if (cleaned[i] === '{') depth += 1;
          else if (cleaned[i] === '}') depth -= 1;
        }
        contexts.push({
          ancestors: [...stack],
          body: cleaned.slice(start, i),
        });
      } else {
        stack.push(prelude);
      }
    } else if (ch === '}') {
      token = '';
      stack.pop();
    } else if (ch === ';') {
      token = '';
    } else {
      token += ch;
    }
  }
  return contexts;
}

describe('src/web/styles.css 现代 Web 平台样式约束', () => {
  it('使用原生 :active-view-transition-type 伪类并彻底移除 data-vt-kind 选择器', () => {
    expect(stylesCss).not.toContain('data-vt-kind');
    expect(stylesCss).toContain(
      'html:active-view-transition-type(ripple)::view-transition-new(root)',
    );
    expect(stylesCss).toContain(
      'html:active-view-transition-type(fade)::view-transition-new(root)',
    );
    expect(stylesCss).toMatch(
      /::view-transition-old\(root\),\s*::view-transition-new\(root\)\s*\{/,
    );
  });

  it('所有 @starting-style 规则均声明在顶层或顶层 @media 内，不嵌套于 @layer 或类选择器', () => {
    const contexts = inspectStartingStyleContexts(stylesCss);
    expect(contexts.length).toBeGreaterThanOrEqual(2);

    for (const ctx of contexts) {
      expect(ctx.ancestors.some((ancestor) => ancestor.startsWith('@layer'))).toBe(false);
      expect(ctx.ancestors.every((ancestor) => ancestor.startsWith('@media'))).toBe(true);
    }

    const topLevel = contexts.find((ctx) => ctx.ancestors.length === 0);
    expect(topLevel).toBeDefined();
    expect(topLevel!.body).toContain('.tag-tray-enter');
    expect(topLevel!.body).toContain('.overlay-enter');
    expect(topLevel!.body).toContain('.control-enter');

    const reducedMotion = contexts.find((ctx) =>
      ctx.ancestors.some((ancestor) => ancestor.includes('prefers-reduced-motion: reduce')),
    );
    expect(reducedMotion).toBeDefined();
    expect(reducedMotion!.body).toContain('.tag-tray-enter');
    expect(reducedMotion!.body).toContain('.overlay-enter');
    expect(reducedMotion!.body).toContain('.control-enter');
  });

  it('壁纸激活态提供高可读半透明表面并在高对比与强制配色下维持可读性保护', () => {
    expect(stylesCss).toMatch(
      /html\.has-background\s*\{[^}]*--card:\s*rgb\(255 255 255 \/ 0\.92\)/,
    );
    expect(stylesCss).toMatch(
      /html\.has-background\.dark\s*\{[^}]*--card:\s*rgb\(17 24 39 \/ 0\.9\)/,
    );
    expect(stylesCss).toMatch(
      /@media \(forced-colors: active\)\s*\{[\s\S]*html\.has-background::before\s*\{\s*display:\s*none;/,
    );
  });
});
