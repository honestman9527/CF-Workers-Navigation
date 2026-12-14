import type { BootstrapOptions, Category } from './api/types';

import { UNCATEGORIZED_SLUG } from './api/types';
import { COMMON_CATEGORY_SYSTEM_KEY } from './category-rules';

export const MAX_BOOTSTRAP_GROUPS = 6;

export type LandingCategoryLike = Pick<Category, 'id' | 'parentId' | 'slug' | 'systemKey'>;

export type FeedScope = {
  category?: string;
  categoryOnly?: boolean;
  tag?: string;
  untagged?: boolean;
  query?: string;
};

export type NavigationLanding<T extends LandingCategoryLike = Category> = {
  mode: 'site' | 'web';
  searching: boolean;
  query?: string;
  tag?: string;
  untagged?: boolean;
  /** 默认一级分类（优先内置「常用」，否则首个可见一级）。 */
  defaultRoot?: T;
  /** 请求的分类 slug 对应的根到目标路径（仅包含可见分类与可见祖先）。 */
  path: T[];
  /** 请求了未知、无权或父级不可见的分类（不包含未分类）。 */
  invalidCategory: boolean;
  /** 当前落点所属的一级分类（浏览模式下含回退；未分类或全站搜索下为 undefined）。 */
  root?: T;
  /** 浏览模式下显式命中的一级或二级分类（用于定位与保证预取命中）。 */
  selected?: T;
  /** 非搜索模式下是否落点至未分类（含显式访问未分类或无可见分类降级）。 */
  uncategorized: boolean;
  /** 是否因当前身份无可见一级分类而降级至未分类。 */
  fallbackUncategorized: boolean;
  kind: 'search' | 'uncategorized' | 'groups';
  /** 首屏应挂载/预取的结构化查询范围清单（服务端与客户端共享同一规格）。 */
  eagerFeeds: FeedScope[];
};

function normalizeText(value?: string): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** 判定当前参数是否激活站内搜索（仅 site 模式下存在关键词、标签或无标签筛选时激活）。 */
export function isSiteSearching(
  options: Pick<BootstrapOptions, 'mode' | 'q' | 'tag' | 'untagged'>,
): boolean {
  const mode = options.mode === 'web' ? 'web' : 'site';
  const query = normalizeText(options.q);
  const tag = normalizeText(options.tag);
  const untagged = tag ? undefined : options.untagged ? true : undefined;
  return mode === 'site' && Boolean(query || tag || untagged);
}

/** 解析默认一级分类：优先受保护内置「常用」，否则退回首个可见一级分类。 */
export function findDefaultRootCategory<T extends LandingCategoryLike>(
  categories: readonly T[],
): T | undefined {
  const roots = categories.filter((item) => item.parentId === null);
  return roots.find((item) => item.systemKey === COMMON_CATEGORY_SYSTEM_KEY) ?? roots[0];
}

/**
 * 解析目标分类在当前可见分类集合中的完整根到目标路径。
 * 若分类不存在、或二级分类的父级对当前身份不可见（或存在循环），返回空数组。
 */
export function resolveCategoryPath<T extends LandingCategoryLike>(
  categories: readonly T[],
  requestedSlug?: string,
): T[] {
  const slug = normalizeText(requestedSlug);
  if (!slug || slug === UNCATEGORIZED_SLUG) return [];

  const matched = categories.find((item) => item.slug === slug);
  if (!matched) return [];

  const byId = new Map<number, T>();
  for (const item of categories) byId.set(item.id, item);

  const path: T[] = [];
  const visited = new Set<number>();
  let current: T | undefined = matched;

  while (current) {
    if (visited.has(current.id)) return [];
    visited.add(current.id);
    path.unshift(current);
    if (current.parentId === null) {
      return path;
    }
    current = byId.get(current.parentId);
  }

  return [];
}

/**
 * 跨端共享的纯确定性首屏落点解析器：
 * 统一服务端聚合预取与客户端分类浏览的搜索判定、默认「常用」优先回退、
 * 二级分类父级溯源、未知/无权分类回退与无可见分类降级未分类语义。
 */
export function resolveNavigationLanding<T extends LandingCategoryLike>(
  categories: readonly T[],
  options: BootstrapOptions,
  maxEagerGroups = MAX_BOOTSTRAP_GROUPS,
): NavigationLanding<T> {
  const mode: 'site' | 'web' = options.mode === 'web' ? 'web' : 'site';
  const query = normalizeText(options.q);
  const tag = normalizeText(options.tag);
  const untagged = tag ? undefined : options.untagged ? true : undefined;
  const requestedCategory = normalizeText(options.category);
  const searching = mode === 'site' && Boolean(query || tag || untagged);

  const defaultRoot = findDefaultRootCategory(categories);
  const isRequestedUncategorized = requestedCategory === UNCATEGORIZED_SLUG;
  const path = resolveCategoryPath(categories, requestedCategory);
  const invalidCategory = Boolean(
    requestedCategory && !isRequestedUncategorized && path.length === 0,
  );

  if (searching) {
    const targetCategory = isRequestedUncategorized
      ? UNCATEGORIZED_SLUG
      : invalidCategory
        ? undefined
        : requestedCategory;
    return {
      mode,
      searching: true,
      query,
      tag,
      untagged,
      defaultRoot,
      path,
      invalidCategory,
      root: path[0],
      selected: path[path.length - 1],
      uncategorized: false,
      fallbackUncategorized: false,
      kind: 'search',
      eagerFeeds: [
        {
          category: targetCategory,
          tag,
          untagged,
          query,
        },
      ],
    };
  }

  if (isRequestedUncategorized) {
    return {
      mode,
      searching: false,
      query,
      tag,
      untagged,
      defaultRoot,
      path: [],
      invalidCategory: false,
      root: undefined,
      selected: undefined,
      uncategorized: true,
      fallbackUncategorized: false,
      kind: 'uncategorized',
      eagerFeeds: [{ category: UNCATEGORIZED_SLUG }],
    };
  }

  const root = path[0] ?? defaultRoot;
  const selected = path.length > 0 ? path[path.length - 1] : undefined;

  if (!root) {
    return {
      mode,
      searching: false,
      query,
      tag,
      untagged,
      defaultRoot,
      path: [],
      invalidCategory,
      root: undefined,
      selected: undefined,
      uncategorized: true,
      fallbackUncategorized: true,
      kind: 'uncategorized',
      eagerFeeds: [{ category: UNCATEGORIZED_SLUG }],
    };
  }

  const children = categories.filter((item) => item.parentId === root.id);
  const allGroups = [root, ...children];
  const eagerGroups = allGroups.slice(0, Math.max(1, maxEagerGroups));
  if (selected && !eagerGroups.some((item) => item.id === selected.id)) {
    eagerGroups.push(selected);
  }

  return {
    mode,
    searching: false,
    query,
    tag,
    untagged,
    defaultRoot,
    path,
    invalidCategory,
    root,
    selected,
    uncategorized: false,
    fallbackUncategorized: false,
    kind: 'groups',
    eagerFeeds: eagerGroups.map((group) => ({
      category: group.slug,
      categoryOnly: true,
    })),
  };
}
