import type { Settings } from '@shared/api/types';

import { atom, useAtomValue, useSetAtom } from 'jotai';
import { useCallback, useEffect } from 'react';

import { api } from '@nav/api/client';

export type VisibilityDefaults = Pick<
  Settings,
  'defaultCategoryVisibility' | 'defaultBookmarkVisibility'
>;

const visibilityDefaultsDataAtom = atom<VisibilityDefaults | null>(null);
const visibilityDefaultsErrorAtom = atom<string | null>(null);
const visibilityDefaultsLoadedAtom = atom(false);
const visibilityDefaultsRequestAtom = atom<Promise<void> | null>(null);
const visibilityDefaultsVersionAtom = atom(0);

export const setVisibilityDefaultsCacheAtom = atom(
  null,
  (get, set, defaults: VisibilityDefaults) => {
    set(visibilityDefaultsVersionAtom, get(visibilityDefaultsVersionAtom) + 1);
    set(visibilityDefaultsDataAtom, {
      defaultCategoryVisibility: defaults.defaultCategoryVisibility,
      defaultBookmarkVisibility: defaults.defaultBookmarkVisibility,
    });
    set(visibilityDefaultsErrorAtom, null);
    set(visibilityDefaultsLoadedAtom, true);
  },
);

export const clearVisibilityDefaultsCacheAtom = atom(null, (get, set) => {
  set(visibilityDefaultsVersionAtom, get(visibilityDefaultsVersionAtom) + 1);
  set(visibilityDefaultsDataAtom, null);
  set(visibilityDefaultsErrorAtom, null);
  set(visibilityDefaultsLoadedAtom, false);
  set(visibilityDefaultsRequestAtom, null);
});

const loadVisibilityDefaultsAtom = atom(null, (get, set, options?: { force?: boolean }) => {
  const pending = get(visibilityDefaultsRequestAtom);
  if (pending) return pending;
  if (get(visibilityDefaultsLoadedAtom) && !options?.force) return;
  const version = get(visibilityDefaultsVersionAtom);
  set(visibilityDefaultsErrorAtom, null);
  const request = Promise.resolve()
    .then(() => api.getSettings())
    .then((settings) => {
      if (version !== get(visibilityDefaultsVersionAtom)) return;
      set(visibilityDefaultsDataAtom, {
        defaultCategoryVisibility: settings.defaultCategoryVisibility,
        defaultBookmarkVisibility: settings.defaultBookmarkVisibility,
      });
      set(visibilityDefaultsErrorAtom, null);
      set(visibilityDefaultsLoadedAtom, true);
    })
    .catch((caught: unknown) => {
      if (version !== get(visibilityDefaultsVersionAtom)) return;
      if (caught instanceof DOMException && caught.name === 'AbortError') return;
      set(
        visibilityDefaultsErrorAtom,
        caught instanceof Error ? caught.message : '默认权限加载失败',
      );
    })
    .finally(() => {
      if (version === get(visibilityDefaultsVersionAtom)) {
        set(visibilityDefaultsRequestAtom, null);
      }
    });
  set(visibilityDefaultsRequestAtom, request);
  return request;
});

/** 读取并跨弹窗共享新建分类/书签的默认访问权限。 */
export function useVisibilityDefaults() {
  const data = useAtomValue(visibilityDefaultsDataAtom);
  const error = useAtomValue(visibilityDefaultsErrorAtom);
  const loaded = useAtomValue(visibilityDefaultsLoadedAtom);
  const request = useAtomValue(visibilityDefaultsRequestAtom);
  const load = useSetAtom(loadVisibilityDefaultsAtom);

  useEffect(() => {
    if (!loaded && !request && !error) {
      void load();
    }
  }, [loaded, request, error, load]);

  const refresh = useCallback(() => {
    void load({ force: true });
  }, [load]);

  return {
    data,
    loading: request !== null,
    error,
    refresh,
  };
}
