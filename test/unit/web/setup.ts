import { afterEach, beforeEach } from 'vitest';

import { cleanupAll, createDefaultMatchMedia } from './render';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const jsdomWindow = (globalThis as { jsdom?: { window?: Window } }).jsdom?.window;
if (jsdomWindow) {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: jsdomWindow.localStorage,
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    enumerable: true,
    writable: true,
    value: jsdomWindow.sessionStorage,
  });
}

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: createDefaultMatchMedia(),
  });
});

afterEach(async () => {
  await cleanupAll();
  document.documentElement.className = '';
  document.documentElement.removeAttribute('style');
  for (const key of Object.keys(document.documentElement.dataset)) {
    delete document.documentElement.dataset[key];
  }
  try {
    window.localStorage.clear();
  } catch {
    // 忽略被测试替换为抛错 Storage 的场景
  }
  try {
    window.sessionStorage.clear();
  } catch {
    // 忽略被测试替换为抛错 Storage 的场景
  }
});
