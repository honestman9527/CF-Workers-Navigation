// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { canUseViewTransition, ensureValidFocus, runViewTransition } from '@/lib/viewTransition';

function mockReducedMotion(reduced: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: reduced,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  });
}

beforeEach(() => {
  mockReducedMotion(false);
  document.body.innerHTML = '';
  delete document.documentElement.dataset.vtKind;
  document.documentElement.style.removeProperty('--vt-x');
  document.documentElement.style.removeProperty('--vt-y');
  document.documentElement.style.removeProperty('--vt-r');
  delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
});

afterEach(() => {
  vi.restoreAllMocks();
  delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
});

it('浏览器不支持 startViewTransition 时直接同步执行更新且不写根元素过渡属性', () => {
  const update = vi.fn();
  expect(canUseViewTransition()).toBe(false);
  runViewTransition(update, { kind: 'fade' });
  expect(update).toHaveBeenCalledOnce();
  expect(document.documentElement.dataset.vtKind).toBeUndefined();
});

it('开启 prefers-reduced-motion 时跳过 startViewTransition 直接更新', () => {
  mockReducedMotion(true);
  const startViewTransition = vi.fn();
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: startViewTransition,
  });

  const update = vi.fn();
  expect(canUseViewTransition()).toBe(false);
  runViewTransition(update, { kind: 'ripple' });

  expect(startViewTransition).not.toHaveBeenCalled();
  expect(update).toHaveBeenCalledOnce();
});

it('ripple 模式使用原生 { update, types } 签名写入光圈坐标且不在根元素挂载临时数据属性', async () => {
  let resolveFinished!: () => void;
  const finished = new Promise<void>((resolve) => {
    resolveFinished = resolve;
  });
  const startViewTransition = vi.fn((arg: { update: () => void; types?: string[] }) => {
    arg.update();
    return { finished };
  });
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: startViewTransition,
  });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1000 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

  const origin = document.createElement('button');
  origin.getBoundingClientRect = () => ({ left: 80, top: 60, width: 40, height: 40 }) as DOMRect;
  document.body.appendChild(origin);

  const update = vi.fn();
  runViewTransition(update, { kind: 'ripple', origin });

  expect(startViewTransition).toHaveBeenCalledOnce();
  expect(startViewTransition.mock.calls[0][0]).toMatchObject({
    types: ['ripple'],
  });
  expect(typeof startViewTransition.mock.calls[0][0].update).toBe('function');
  expect(update).toHaveBeenCalledOnce();
  expect(document.documentElement.dataset.vtKind).toBeUndefined();
  expect(document.documentElement.style.getPropertyValue('--vt-x')).toBe('100px');
  expect(document.documentElement.style.getPropertyValue('--vt-y')).toBe('80px');
  const expectedRadius = Math.hypot(900, 720);
  expect(
    Number(document.documentElement.style.getPropertyValue('--vt-r').replace('px', '')),
  ).toBeCloseTo(expectedRadius, 2);

  resolveFinished();
  await finished;
  await Promise.resolve();
  expect(document.documentElement.dataset.vtKind).toBeUndefined();
});

it('fade 模式与缺少 origin 的 ripple 模式统一传递 types: ["fade"]', () => {
  const startViewTransition = vi.fn((arg: { update: () => void; types?: string[] }) => {
    arg.update();
    return { finished: Promise.resolve() };
  });
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: startViewTransition,
  });

  runViewTransition(() => {}, { kind: 'fade' });
  runViewTransition(() => {}, { kind: 'ripple' });

  expect(startViewTransition).toHaveBeenCalledTimes(2);
  expect(startViewTransition.mock.calls[0][0]).toMatchObject({ types: ['fade'] });
  expect(startViewTransition.mock.calls[1][0]).toMatchObject({ types: ['fade'] });
  expect(document.documentElement.dataset.vtKind).toBeUndefined();
});

it('仅支持单回调旧签名的浏览器平滑回退至单回调过渡且不重复执行更新', () => {
  const calls: string[] = [];
  const startViewTransition = vi.fn((arg: unknown) => {
    if (typeof arg !== 'function') {
      calls.push('options-rejected');
      throw new TypeError("parameter 1 is not of type 'Function'");
    }
    calls.push('callback-fallback');
    (arg as () => void)();
    return { finished: Promise.resolve() };
  });
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: startViewTransition,
  });

  const update = vi.fn();
  runViewTransition(update, { kind: 'fade' });

  expect(calls).toEqual(['options-rejected', 'callback-fallback']);
  expect(update).toHaveBeenCalledOnce();
});

it('finished 被取消拒绝时静默处理且不产生未处理异常', async () => {
  let rejectFinished!: (reason?: unknown) => void;
  const finished = new Promise<void>((_, reject) => {
    rejectFinished = reject;
  });
  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: vi.fn((arg: { update: () => void }) => {
      arg.update();
      return { finished };
    }),
  });

  const update = vi.fn();
  runViewTransition(update, { kind: 'fade' });

  rejectFinished(new DOMException('Transition aborted', 'AbortError'));
  await expect(finished).rejects.toThrow();
  await Promise.resolve();

  expect(document.documentElement.dataset.vtKind).toBeUndefined();
});

it('视图切换期间若原聚焦控件保留则维持原焦点，原节点被卸载则回退至候选控件或主内容标题锚点', async () => {
  const heading = document.createElement('h1');
  heading.id = 'front-main';
  heading.tabIndex = -1;
  heading.textContent = '书签柜网站导航';

  const stayButton = document.createElement('button');
  stayButton.textContent = '图标视图';

  const transientButton = document.createElement('button');
  transientButton.textContent = '临时按钮';

  document.body.append(heading, stayButton, transientButton);

  Object.defineProperty(document, 'startViewTransition', {
    configurable: true,
    value: vi.fn((arg: { update: () => void }) => {
      arg.update();
      return { finished: Promise.resolve() };
    }),
  });

  // 触发节点未卸载时，保留在原按钮上
  stayButton.focus();
  runViewTransition(() => {}, { kind: 'fade', focusFallback: stayButton });
  expect(document.activeElement).toBe(stayButton);

  // 原聚焦节点在更新中被卸载且无有效候选时，回退至主内容标题锚点
  transientButton.focus();
  runViewTransition(
    () => {
      transientButton.remove();
    },
    { kind: 'fade' },
  );
  expect(document.activeElement).toBe(heading);

  // ensureValidFocus 在显式候选控件有效时优先回退至候选控件
  heading.blur();
  expect(ensureValidFocus([stayButton])).toBe(stayButton);
  expect(document.activeElement).toBe(stayButton);
});
