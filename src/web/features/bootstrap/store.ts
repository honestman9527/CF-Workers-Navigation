import type { BootstrapOptions, BootstrapPayload } from '@shared/api/types';

import { atom } from 'jotai';

import { api } from '@nav/api/client';
import { parseNavigationSearch, readSearchMode } from '@nav/features/navigation/search';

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

/** 由认证初始化只消费一次预取 Promise，避免与页面生命周期产生重复请求。 */
export function takeBootstrapPrefetch(): Promise<BootstrapPayload | null> | null {
  const pending = prefetchPromise;
  prefetchPromise = null;
  return pending;
}
