import type { Settings } from '@shared/api/types';

import { createStore, Provider } from 'jotai';
import { act, useEffect, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import {
  clearVisibilityDefaultsCacheAtom,
  useVisibilityDefaults,
} from '@/features/visibility/useVisibilityDefaults';

import { mount } from '../../render';

vi.mock('@/api/client', async () => {
  const { ApiError } = await import('@shared/api/client');
  return {
    api: { getSettings: vi.fn() },
    ApiError,
  };
});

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

beforeEach(() => {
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
  vi.mocked(api.getSettings).mockResolvedValue(sampleSettings);
  const store = createStore();
  const first = vi.fn();
  const second = vi.fn();
  let remountProbe!: () => void;

  function Host() {
    const [tick, setTick] = useState(0);
    remountProbe = () => setTick((v) => v + 1);
    return (
      <Provider store={store}>
        <Probe key={tick} onReady={first} />
        {tick === 0 ? <Probe onReady={second} /> : null}
      </Provider>
    );
  }

  await mount(<Host />);

  expect(api.getSettings).toHaveBeenCalledOnce();
  expect(first).toHaveBeenLastCalledWith('private');
  expect(second).toHaveBeenLastCalledWith('private');

  await act(async () => {
    store.set(clearVisibilityDefaultsCacheAtom);
    remountProbe();
  });

  expect(api.getSettings).toHaveBeenCalledTimes(2);
});
