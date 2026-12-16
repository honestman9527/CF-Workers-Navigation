import type { ReactNode } from 'react';

import { act } from 'react';
import { createRoot } from 'react-dom/client';

const activeCleanups = new Set<() => Promise<void>>();

export function createDefaultMatchMedia(): typeof window.matchMedia {
  return (query = '') => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  });
}

export async function mount(element: ReactNode) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  if (typeof window.matchMedia !== 'function') {
    window.matchMedia = createDefaultMatchMedia();
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  let cleaned = false;

  const cleanup = async () => {
    if (cleaned) return;
    cleaned = true;
    activeCleanups.delete(cleanup);
    await act(() => root.unmount());
    container.remove();
  };

  activeCleanups.add(cleanup);
  await act(async () => root.render(element));
  return { container, cleanup };
}

export async function cleanupAll() {
  for (const cleanup of activeCleanups) {
    await cleanup();
  }
}

export async function fill(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype =
    input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  await act(() => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

export async function click(button: HTMLElement) {
  await act(() => {
    button.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    button.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    button.click();
  });
}

export async function pressKey(
  target: EventTarget,
  key: string,
  init: Omit<KeyboardEventInit, 'key'> = {},
) {
  await act(() => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  });
}

export function buttonWithText(container: HTMLElement, text: string) {
  const button = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (item) => item.textContent?.trim() === text,
  );
  if (!button) throw new Error(`未找到按钮：${text}`);
  return button;
}
