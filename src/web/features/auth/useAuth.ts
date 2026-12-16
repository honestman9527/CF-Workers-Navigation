import { useSetAtom, useStore } from 'jotai';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api, ApiError, invalidateApiRequests } from '@/api/client';
import {
  invalidateBootstrapChannel,
  peekBootstrapPrefetch,
  settleBootstrapPrefetch,
} from '@/features/bootstrap/store';
import { updateSettingsCacheAtom } from '@/features/settings/store';
import {
  clearVisibilityDefaultsCacheAtom,
  setVisibilityDefaultsCacheAtom,
} from '@/features/visibility/useVisibilityDefaults';
import { clearIconFailureCache } from '@/lib/iconCache';
import { setApiCacheScope } from '@shared/api/client';

export function useAuth() {
  const [authed, setAuthed] = useState(false);
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const authRef = useRef(false);
  const store = useStore();
  const updateSettingsCache = useSetAtom(updateSettingsCacheAtom);
  const setVisibilityDefaultsCache = useSetAtom(setVisibilityDefaultsCacheAtom);
  const clearVisibilityDefaultsCache = useSetAtom(clearVisibilityDefaultsCacheAtom);

  const transition = useCallback(
    (value: boolean) => {
      authRef.current = value;
      setApiCacheScope(value ? 'admin' : 'public');
      generation.current += 1;
      invalidateApiRequests();
      clearIconFailureCache();
      invalidateBootstrapChannel(store);
      clearVisibilityDefaultsCache();
      setAuthed(value);
    },
    [store, clearVisibilityDefaultsCache],
  );

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const current = generation.current;
      try {
        await api.me(signal);
        if (current === generation.current && !signal?.aborted && !authRef.current)
          transition(true);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        if (
          error instanceof ApiError &&
          error.status === 401 &&
          current === generation.current &&
          !signal?.aborted &&
          authRef.current
        )
          transition(false);
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [transition],
  );

  useEffect(() => {
    const controller = new AbortController();
    const pendingPrefetch = peekBootstrapPrefetch(store);
    if (pendingPrefetch) {
      void pendingPrefetch.promise.then((payload) => {
        if (controller.signal.aborted) return;
        const accepted = settleBootstrapPrefetch(store, pendingPrefetch.epoch, payload);
        if (!accepted) return;
        if (payload) {
          updateSettingsCache(payload.settings);
          if (payload.authed && payload.visibilityDefaults) {
            setVisibilityDefaultsCache(payload.visibilityDefaults);
          }
          authRef.current = payload.authed;
          setApiCacheScope(payload.authed ? 'admin' : 'public');
          setAuthed(payload.authed);
          setLoading(false);
          return;
        }
        void refresh(controller.signal);
      });
    } else {
      void refresh(controller.signal);
    }
    const check = () => {
      if (authRef.current && document.visibilityState === 'visible') {
        void refresh(controller.signal);
      }
    };
    const expired = () => {
      if (authRef.current) transition(false);
    };
    window.addEventListener('focus', check);
    window.addEventListener('nav-session-expired', expired);
    const timer = window.setInterval(check, 60_000);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('nav-session-expired', expired);
    };
  }, [refresh, transition, store, updateSettingsCache, setVisibilityDefaultsCache]);

  return {
    authed,
    loading,
    async login(password: string, rememberDays?: 7 | 30) {
      await api.login(password, rememberDays ? { rememberDays } : undefined);
      transition(true);
    },
    async logout() {
      try {
        await api.logout();
      } catch (error) {
        if (!(error instanceof ApiError && error.status === 401)) throw error;
      }
      transition(false);
    },
  };
}
