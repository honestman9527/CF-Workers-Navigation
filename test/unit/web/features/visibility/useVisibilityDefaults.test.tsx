// @vitest-environment jsdom
import type { Settings } from '@shared/api/types';

import { createStore, Provider } from 'jotai';
import { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

import { api } from '@nav/api/client';
import {
  clearVisibilityDefaultsCacheAtom,
  useVisibilityDefaults,
} from '@nav/features/visibility/useVisibilityDefaults';

vi.mock('@nav/api/client', () => ({
  api: { getSettings: vi.fn() },
}));

const sampleSettings: Settings = {
  defaultCategoryVisibility: 'private',
  defaultBookmarkVisibility: 'private',
  faviconProxyUrl: 'https://icon.horse/icon/{domain}',
  faviconProxyEnabled: true,
  searchEngines: [],
  defaultEngineId: 'google',
  backgroundImageUrl: '',
  backgroundImageEnabled: false,
};

let cleanup: (() => Promise<void>) | undefined;

afterEach(async () => {
  await cleanup?.();
  cleanup = undefined;
  vi.clearAllMocks();
});

function Probe({ onReady }: { onReady: (visibility?: string) => void }) {
  const { data } = useVisibilityDefaults();
  useEffect(() => {
    onReady(data?.defaultBookmarkVisibility);
  }, [data, onReady]);
  return null;
}

it('跨弹窗复用默认权限缓存，仅在清空缓存后重新请求', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.mocked(api.getSettings).mockResolvedValue(sampleSettings);
  const store = createStore();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  cleanup = async () => {
    await act(() => root.unmount());
    container.remove();
  };

  const first = vi.fn();
  const second = vi.fn();

  await act(async () => {
    root.render(
      <Provider store={store}>
        <Probe onReady={first} />
        <Probe onReady={second} />
      </Provider>,
    );
  });

  expect(api.getSettings).toHaveBeenCalledOnce();
  expect(first).toHaveBeenLastCalledWith('private');
  expect(second).toHaveBeenLastCalledWith('private');

  await act(async () => {
    store.set(clearVisibilityDefaultsCacheAtom);
  });

  await act(async () => {
    root.render(
      <Provider store={store}>
        <Probe onReady={first} />
      </Provider>,
    );
  });

  expect(api.getSettings).toHaveBeenCalledTimes(2);
});
