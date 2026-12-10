import type { BootstrapOptions, BootstrapPayload } from '@shared/api/types';

import { atom } from 'jotai';

import { api } from '@/api/client';
import { parseNavigationSearch, readSearchMode } from '@/features/navigation/search';

export const bootstrapSnapshotAtom = atom<BootstrapPayload | null>(null);

let prefetchPromise: Promise<BootstrapPayload | null> | null = null;
let prefetchStarted = false;

function buildBootstrapOptions(): BootstrapOptions {
  if (typeof window === 'undefined') return {};
  const params = new URLSearchParams(window.location.search);
  const raw: Record<string, string> = {};
  for (const [key, value] of params.entries()) {
    raw[key] = value;
  }
  const search = parseNavigationSearch(raw);
  return {
    category: search.category,
    q: search.q,
    tag: search.tag,
    untagged: search.untagged,
    mode: search.mode ?? readSearchMode(),
  };
}

/** 仅在首页冷启动时尽早发起聚合预取，将多轮 RTT 合并为 1 次。 */
export function startBootstrapPrefetch() {
  if (prefetchStarted || typeof window === 'undefined') return;
  if (window.location.pathname !== '/') return;
  if (typeof api.getBootstrap !== 'function') return;
  prefetchStarted = true;
  const options = buildBootstrapOptions();
  prefetchPromise = api.getBootstrap(options).catch(() => null);
}

/** 读取冷启动预取 Promise（不立即销毁，兼容 React StrictMode 双次挂载复用）。 */
export function peekBootstrapPrefetch(): Promise<BootstrapPayload | null> | null {
  return prefetchPromise;
}

/** 在认证水合真正消费完预取结果后清理引用。 */
export function clearBootstrapPrefetch() {
  prefetchPromise = null;
}

/** 仅用于测试重置模块级预取状态。 */
export function resetBootstrapPrefetchForTest() {
  prefetchPromise = null;
  prefetchStarted = false;
}
