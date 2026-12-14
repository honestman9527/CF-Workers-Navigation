import type { BootstrapOptions, BootstrapPayload } from '@shared/api/types';

import { atom, getDefaultStore } from 'jotai';

import { api } from '@/api/client';
import { parseNavigationSearch, readSearchMode } from '@/features/navigation/search';

export type BootstrapStore = ReturnType<typeof getDefaultStore>;

type BootstrapChannelState = {
  epoch: number;
  prefetchStarted: boolean;
  prefetchPromise: Promise<BootstrapPayload | null> | null;
  prefetchController: AbortController | null;
  snapshot: BootstrapPayload | null;
};

const INITIAL_CHANNEL_STATE: BootstrapChannelState = {
  epoch: 0,
  prefetchStarted: false,
  prefetchPromise: null,
  prefetchController: null,
  snapshot: null,
};

/** 托管于 Jotai store 内的冷启动聚合预取与一次性水合通道，消除模块级全局可变状态。 */
const bootstrapChannelAtom = atom<BootstrapChannelState>(INITIAL_CHANNEL_STATE);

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
export function startBootstrapPrefetch(store: BootstrapStore = getDefaultStore()) {
  if (typeof window === 'undefined') return;
  if (window.location.pathname !== '/') return;
  if (typeof api.getBootstrap !== 'function') return;

  const current = store.get(bootstrapChannelAtom);
  if (current.prefetchStarted) return;

  const controller = new AbortController();
  const options = buildBootstrapOptions();
  const promise = api.getBootstrap(options, controller.signal).catch(() => null);

  store.set(bootstrapChannelAtom, {
    ...current,
    prefetchStarted: true,
    prefetchPromise: promise,
    prefetchController: controller,
  });
}

/** 读取仍在途的冷启动预取及所属代数（不立即销毁，兼容 React StrictMode 双次挂载复用）。 */
export function peekBootstrapPrefetch(
  store: BootstrapStore = getDefaultStore(),
): { epoch: number; promise: Promise<BootstrapPayload | null> } | null {
  const current = store.get(bootstrapChannelAtom);
  if (!current.prefetchPromise) return null;
  return { epoch: current.epoch, promise: current.prefetchPromise };
}

/**
 * 结算冷启动预取结果并写入按认证身份隔离的一次性快照。
 * 若在途期间发生过身份切换或作废（epoch 变更），直接丢弃迟到响应并返回 false。
 */
export function settleBootstrapPrefetch(
  store: BootstrapStore,
  epoch: number,
  payload: BootstrapPayload | null,
): boolean {
  const current = store.get(bootstrapChannelAtom);
  if (current.epoch !== epoch) return false;
  store.set(bootstrapChannelAtom, {
    ...current,
    prefetchPromise: null,
    prefetchController: null,
    snapshot: payload,
  });
  return true;
}

/** 身份切换或会话失效时立即作废在途预取并销毁未消费快照，杜绝跨会话私有数据残留。 */
export function invalidateBootstrapChannel(store: BootstrapStore = getDefaultStore()) {
  const current = store.get(bootstrapChannelAtom);
  current.prefetchController?.abort();
  store.set(bootstrapChannelAtom, {
    epoch: current.epoch + 1,
    prefetchStarted: current.prefetchStarted,
    prefetchPromise: null,
    prefetchController: null,
    snapshot: null,
  });
}

/** 按当前认证身份读取待消费的一次性冷启动快照；身份不匹配时返回 null。 */
export function readBootstrapSnapshot(
  store: BootstrapStore,
  authed: boolean,
): BootstrapPayload | null {
  const snapshot = store.get(bootstrapChannelAtom).snapshot;
  if (!snapshot || snapshot.authed !== authed) return null;
  return snapshot;
}

/** 首页完成首次水合挂载后立即销毁已消费的冷启动快照（幂等，兼容 StrictMode）。 */
export function consumeBootstrapSnapshot(store: BootstrapStore, consumed: BootstrapPayload | null) {
  if (!consumed) return;
  const current = store.get(bootstrapChannelAtom);
  if (current.snapshot !== consumed) return;
  store.set(bootstrapChannelAtom, {
    ...current,
    snapshot: null,
  });
}

/** 显式向受控水合通道注入一次性快照，并作废之前的在途预取。 */
export function seedBootstrapSnapshot(store: BootstrapStore, payload: BootstrapPayload) {
  const current = store.get(bootstrapChannelAtom);
  current.prefetchController?.abort();
  store.set(bootstrapChannelAtom, {
    epoch: current.epoch + 1,
    prefetchStarted: true,
    prefetchPromise: null,
    prefetchController: null,
    snapshot: payload,
  });
}
