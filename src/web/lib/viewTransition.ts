import { flushSync } from 'react-dom';

export type ViewTransitionKind = 'ripple' | 'fade';

export type ViewTransitionOptions = {
  origin?: HTMLElement | null;
  kind?: ViewTransitionKind;
  /** 切换后若当前焦点落空且原聚焦节点已不可用，优先回退到此目标控件。 */
  focusFallback?: HTMLElement | null;
};

type ViewTransitionLike = {
  finished?: Promise<unknown>;
};

type StartViewTransitionOptions = {
  update: () => void;
  types?: string[];
};

type DocumentWithViewTransition = Document & {
  startViewTransition?: (
    callbackOrOptions: (() => void) | StartViewTransitionOptions,
  ) => ViewTransitionLike | undefined;
};

const MAIN_FOCUS_ANCHOR_SELECTORS = [
  '#front-main',
  '#admin-main h1[tabindex="-1"]',
  'main h1[tabindex="-1"]',
  '#admin-main',
  'h1[tabindex="-1"]',
  'main[tabindex="-1"]',
] as const;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

export function canUseViewTransition(): boolean {
  return (
    typeof document !== 'undefined' &&
    typeof (document as DocumentWithViewTransition).startViewTransition === 'function' &&
    !prefersReducedMotion()
  );
}

function isUsableFocusTarget(element: unknown): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  if (!element.isConnected) return false;
  if (element === document.body || element === document.documentElement) return false;
  if ('disabled' in element && Boolean((element as HTMLButtonElement).disabled)) return false;
  if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  return true;
}

export function findMainFocusAnchor(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  for (const selector of MAIN_FOCUS_ANCHOR_SELECTORS) {
    const match = document.querySelector<HTMLElement>(selector);
    if (match?.isConnected) return match;
  }
  return null;
}

/**
 * 校验当前键盘焦点是否仍停留在有效控件或可见锚点上；
 * 若因 DOM 替换或视图切换落空到 body / null / 已卸载节点，则按顺序回退至候选触发控件或主内容标题锚点。
 */
export function ensureValidFocus(
  candidates: Array<HTMLElement | null | undefined> = [],
): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  if (isUsableFocusTarget(document.activeElement)) {
    return document.activeElement;
  }
  for (const candidate of candidates) {
    if (isUsableFocusTarget(candidate)) {
      candidate.focus({ preventScroll: true });
      return candidate;
    }
  }
  const anchor = findMainFocusAnchor();
  if (anchor) {
    anchor.focus({ preventScroll: true });
    return anchor;
  }
  return null;
}

/**
 * 以原生 View Transitions API（优先使用携带 `types` 的标准对象签名）包裹状态切换；
 * 仅支持单回调旧签名的浏览器自动回退至基础视图过渡，不支持或开启减少动态偏好时直接同步更新，
 * 并在更新与过渡结束后保障键盘焦点不会落空。
 */
export function runViewTransition(update: () => void, options?: ViewTransitionOptions) {
  const previousActive =
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const focusCandidates = [previousActive, options?.focusFallback, options?.origin];
  const preserveFocus = () => {
    ensureValidFocus(focusCandidates);
  };

  if (!canUseViewTransition()) {
    update();
    preserveFocus();
    return;
  }

  const doc = document as DocumentWithViewTransition;
  const root = document.documentElement;
  const kind = options?.kind ?? 'fade';
  const origin = options?.origin;
  const type: ViewTransitionKind = kind === 'ripple' && origin ? 'ripple' : 'fade';

  if (type === 'ripple' && origin) {
    const rect = origin.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    root.style.setProperty('--vt-x', `${x}px`);
    root.style.setProperty('--vt-y', `${y}px`);
    root.style.setProperty('--vt-r', `${radius}px`);
  }

  let updated = false;
  const runUpdate = () => {
    if (updated) return;
    updated = true;
    flushSync(update);
    preserveFocus();
  };

  let transition: ViewTransitionLike | undefined;
  try {
    transition = doc.startViewTransition!({
      update: runUpdate,
      types: [type],
    });
  } catch {
    if (!updated) {
      try {
        transition = doc.startViewTransition!(runUpdate);
      } catch {
        if (!updated) {
          update();
          preserveFocus();
        }
        return;
      }
    }
  }

  void transition?.finished?.then(preserveFocus, preserveFocus);
}
