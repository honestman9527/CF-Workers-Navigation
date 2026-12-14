import type { CategoryNode } from '@/features/categories/tree';

import { useLocation, useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { canUseViewTransition, ensureValidFocus } from '@/lib/viewTransition';
import { resolveNavigationLanding } from '@shared/navigation';

import { categorySectionId, flattenCategoryTree } from './categoryBrowse';
import {
  parseNavigationSearch,
  readSearchMode,
  saveSearchMode,
  type NavigationSearch,
} from './search';

/** URL 是当前分类与筛选的唯一来源；历史只保存滚动，不记忆各一级的二级选择。 */
export function useCategoryBrowse(roots: CategoryNode[], ready: boolean) {
  const location = useLocation();
  const navigate = useNavigate();
  const search = parseNavigationSearch(location.search);
  const entryKey = location.state.__TSR_key ?? location.href;
  const [preferredMode, setPreferredMode] = useState(readSearchMode);
  const [missingCategory, setMissingCategory] = useState(false);
  const mode = search.mode ?? preferredMode;
  const flatCategories = useMemo(() => flattenCategoryTree(roots), [roots]);
  const landing = useMemo(
    () =>
      resolveNavigationLanding(flatCategories, {
        category: search.category,
        q: search.q,
        tag: search.tag,
        untagged: search.untagged,
        mode,
      }),
    [flatCategories, search.category, search.q, search.tag, search.untagged, mode],
  );
  const searching = landing.searching;
  const defaultRoot = landing.defaultRoot;
  const invalidCategory = ready && landing.invalidCategory;
  const resolvedRoot = invalidCategory ? undefined : landing.root;
  const fallbackUncategorized = ready && !invalidCategory && landing.fallbackUncategorized;
  const [snapshots] = useState(() => new Map<string, number>());
  const lastEntry = useRef<string | undefined>(undefined);
  const browseTops = useRef(new Map<string, number>());
  const previousView = useRef({ searching, category: search.category });
  const remember = useCallback(() => {
    if (ready) {
      snapshots.set(entryKey, window.scrollY);
      if (!searching) browseTops.current.set(search.category ?? '', window.scrollY);
    }
  }, [entryKey, ready, snapshots, searching, search.category]);
  useEffect(() => {
    saveSearchMode(mode);
    setPreferredMode(mode);
  }, [mode]);
  useLayoutEffect(() => {
    if (!ready) return;
    if (lastEntry.current !== entryKey) {
      const restored =
        previousView.current.searching &&
        !searching &&
        previousView.current.category === search.category
          ? browseTops.current.get(search.category ?? '')
          : undefined;
      const top = snapshots.get(entryKey) ?? restored;
      const target =
        !searching && search.category
          ? document.getElementById(categorySectionId(search.category))
          : null;
      if (top === undefined && target?.matches('section[aria-current="location"]')) {
        target.scrollIntoView({ block: 'start', behavior: 'instant' });
      } else {
        window.scrollTo({ top: top ?? 0, behavior: 'instant' });
      }
      lastEntry.current = entryKey;
    }
    previousView.current = { searching, category: search.category };
    window.addEventListener('scroll', remember, { passive: true });
    return () => window.removeEventListener('scroll', remember);
  }, [entryKey, ready, snapshots, remember, searching, search.category]);
  const update = useCallback(
    (
      next: NavigationSearch | ((previous: NavigationSearch) => NavigationSearch),
      replace = false,
      options?: { viewTransition?: boolean; focusFallback?: HTMLElement | null },
    ) => {
      remember();
      const previousActive =
        typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const useViewTransition = Boolean(options?.viewTransition) && canUseViewTransition();
      const navPromise = navigate({
        to: '/',
        search: (previous) =>
          parseNavigationSearch(
            typeof next === 'function' ? next(parseNavigationSearch(previous)) : next,
          ),
        replace,
        resetScroll: false,
        viewTransition: useViewTransition,
      });
      if (options?.viewTransition) {
        void Promise.resolve(navPromise).finally(() => {
          ensureValidFocus([previousActive, options.focusFallback]);
        });
      }
      return navPromise;
    },
    [navigate, remember],
  );
  useEffect(() => {
    if (!invalidCategory) return;
    setMissingCategory(true);
    void update((previous) => ({ ...previous, category: undefined }), true);
  }, [invalidCategory, update]);
  function selectCategory(slug?: string, query = search.q ?? '') {
    setMissingCategory(false);
    return update((previous) => ({
      ...previous,
      mode,
      category: slug,
      q: query.trim() || undefined,
    }));
  }
  return {
    search,
    mode,
    searching,
    update,
    selectCategory,
    defaultRoot,
    root: resolvedRoot,
    activeRoot: resolvedRoot?.slug,
    fallbackUncategorized,
    missingCategory,
    invalidCategory,
  };
}
