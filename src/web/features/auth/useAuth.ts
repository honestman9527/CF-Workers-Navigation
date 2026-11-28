import { useSetAtom } from 'jotai';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api, ApiError, invalidateApiRequests } from '@nav/api/client';
import { bootstrapSnapshotAtom, takeBootstrapPrefetch } from '@nav/features/bootstrap/store';
import { updateSettingsCacheAtom } from '@nav/features/settings/store';
import {
  clearVisibilityDefaultsCacheAtom,
  setVisibilityDefaultsCacheAtom,
} from '@nav/features/visibility/useVisibilityDefaults';

export function useAuth() {
  const [authed, setAuthed] = useState(false);
  const [loading, setLoading] = useState(true);
  const generation = useRef(0);
  const authRef = useRef(false);
  const setBootstrapSnapshot = useSetAtom(bootstrapSnapshotAtom);
  const updateSettingsCache = useSetAtom(updateSettingsCacheAtom);
  const setVisibilityDefaultsCache = useSetAtom(setVisibilityDefaultsCacheAtom);
  const clearVisibilityDefaultsCache = useSetAtom(clearVisibilityDefaultsCacheAtom);

  const transition = useCallback(
    (value: boolean) => {
      authRef.current = value;
      generation.current += 1;
      invalidateApiRequests();
      setBootstrapSnapshot(null);
      clearVisibilityDefaultsCache();
      setAuthed(value);
    },
    [setBootstrapSnapshot, clearVisibilityDefaultsCache],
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
    const bootstrapPromise = takeBootstrapPrefetch();
    if (bootstrapPromise) {
      void bootstrapPromise.then((payload) => {
        if (controller.signal.aborted) return;
        if (payload) {
          setBootstrapSnapshot(payload);
          updateSettingsCache(payload.settings);
          if (payload.authed && payload.visibilityDefaults) {
            setVisibilityDefaultsCache(payload.visibilityDefaults);
          }
          authRef.current = payload.authed;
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
      if (document.visibilityState === 'visible') void refresh(controller.signal);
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
  }, [refresh, transition, setBootstrapSnapshot, updateSettingsCache, setVisibilityDefaultsCache]);

  return {
    authed,
    loading,
    async login(password: string) {
      await api.login(password);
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
