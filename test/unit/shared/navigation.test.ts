import type { Category } from '../../../src/shared/api/types';

import { describe, expect, it } from 'vitest';

import {
  findDefaultRootCategory,
  isSiteSearching,
  MAX_BOOTSTRAP_GROUPS,
  resolveCategoryPath,
  resolveNavigationLanding,
} from '../../../src/shared/navigation';

function cat(
  id: number,
  slug: string,
  parentId: number | null = null,
  systemKey: Category['systemKey'] = null,
): Category {
  return {
    id,
    name: slug,
    slug,
    parentId,
    icon: null,
    sortOrder: id,
    systemKey,
    visibility: 'public',
    effectiveVisibility: 'public',
    bookmarkCount: 0,
  };
}

describe('shared/navigation 跨端首屏落点解析', () => {
  it('按 mode 与规范化筛选参数判定站内搜索激活', () => {
    expect(isSiteSearching({})).toBe(false);
    expect(isSiteSearching({ q: '   ' })).toBe(false);
    expect(isSiteSearching({ q: 'docs' })).toBe(true);
    expect(isSiteSearching({ tag: 'work' })).toBe(true);
    expect(isSiteSearching({ untagged: true })).toBe(true);
    expect(isSiteSearching({ mode: 'web', q: 'docs', tag: 'work', untagged: true })).toBe(false);
  });

  it('默认一级分类优先受保护内置「常用」，缺失时回退首个可见一级', () => {
    const withCommon = [cat(1, 'tools'), cat(2, 'common', null, 'common'), cat(3, 'reading')];
    expect(findDefaultRootCategory(withCommon)?.slug).toBe('common');

    const withoutCommon = [cat(1, 'tools'), cat(2, 'reading')];
    expect(findDefaultRootCategory(withoutCommon)?.slug).toBe('tools');
    expect(findDefaultRootCategory([])).toBeUndefined();
  });

  it('支持一级与二级分类向可见父级溯源，并拦截孤立或循环节点', () => {
    const categories = [
      cat(1, 'dev'),
      cat(2, 'frontend', 1),
      cat(3, 'orphan', 999),
      cat(4, 'loop-a', 5),
      cat(5, 'loop-b', 4),
    ];

    expect(resolveCategoryPath(categories, 'dev').map((item) => item.slug)).toEqual(['dev']);
    expect(resolveCategoryPath(categories, 'frontend').map((item) => item.slug)).toEqual([
      'dev',
      'frontend',
    ]);
    expect(resolveCategoryPath(categories, 'orphan')).toEqual([]);
    expect(resolveCategoryPath(categories, 'loop-a')).toEqual([]);
    expect(resolveCategoryPath(categories, 'uncategorized')).toEqual([]);
  });

  it('浏览模式对默认入口、二级分类越界预取与未知分类回退给出确定性结果', () => {
    const categories = [
      cat(1, 'common', null, 'common'),
      cat(2, 'dev'),
      cat(3, 'sub-1', 2),
      cat(4, 'sub-2', 2),
      cat(5, 'sub-3', 2),
      cat(6, 'sub-4', 2),
      cat(7, 'sub-5', 2),
      cat(8, 'sub-6', 2),
      cat(9, 'sub-7', 2),
    ];

    // 默认无参数命中「常用」
    const defaultLanding = resolveNavigationLanding(categories, {});
    expect(defaultLanding.kind).toBe('groups');
    expect(defaultLanding.root?.slug).toBe('common');
    expect(defaultLanding.invalidCategory).toBe(false);
    expect(defaultLanding.eagerFeeds).toEqual([{ category: 'common', categoryOnly: true }]);

    // 选中超出前 MAX_BOOTSTRAP_GROUPS 的二级分类时，额外纳入该选中分组
    const deepChildLanding = resolveNavigationLanding(categories, { category: 'sub-7' });
    expect(deepChildLanding.kind).toBe('groups');
    expect(deepChildLanding.root?.slug).toBe('dev');
    expect(deepChildLanding.selected?.slug).toBe('sub-7');
    expect(deepChildLanding.eagerFeeds).toHaveLength(MAX_BOOTSTRAP_GROUPS + 1);
    expect(deepChildLanding.eagerFeeds.at(-1)).toEqual({
      category: 'sub-7',
      categoryOnly: true,
    });

    // 未知/无权分类标记 invalidCategory 并回退到默认「常用」
    const unknownLanding = resolveNavigationLanding(categories, { category: 'secret' });
    expect(unknownLanding.invalidCategory).toBe(true);
    expect(unknownLanding.root?.slug).toBe('common');
    expect(unknownLanding.eagerFeeds).toEqual([{ category: 'common', categoryOnly: true }]);
  });

  it('显式未分类、无可见分类降级与站内搜索参数规范化保持一致', () => {
    const categories = [cat(1, 'common', null, 'common'), cat(2, 'dev')];

    const explicitUncategorized = resolveNavigationLanding(categories, {
      category: 'uncategorized',
    });
    expect(explicitUncategorized.kind).toBe('uncategorized');
    expect(explicitUncategorized.uncategorized).toBe(true);
    expect(explicitUncategorized.fallbackUncategorized).toBe(false);
    expect(explicitUncategorized.invalidCategory).toBe(false);
    expect(explicitUncategorized.eagerFeeds).toEqual([{ category: 'uncategorized' }]);

    // 访客无任何可见分类时降级为未分类
    const guestEmpty = resolveNavigationLanding([], {});
    expect(guestEmpty.kind).toBe('uncategorized');
    expect(guestEmpty.uncategorized).toBe(true);
    expect(guestEmpty.fallbackUncategorized).toBe(true);
    expect(guestEmpty.eagerFeeds).toEqual([{ category: 'uncategorized' }]);

    // 站内搜索下 tag 覆盖 untagged，未知分类回退为全站范围
    const searchWithUnknownCat = resolveNavigationLanding(categories, {
      mode: 'site',
      category: 'hidden-cat',
      q: '  Workers  ',
      tag: 'docs',
      untagged: true,
    });
    expect(searchWithUnknownCat.kind).toBe('search');
    expect(searchWithUnknownCat.searching).toBe(true);
    expect(searchWithUnknownCat.invalidCategory).toBe(true);
    expect(searchWithUnknownCat.untagged).toBeUndefined();
    expect(searchWithUnknownCat.eagerFeeds).toEqual([
      {
        category: undefined,
        tag: 'docs',
        untagged: undefined,
        query: 'Workers',
      },
    ]);

    // web 模式携带关键词仍按分类浏览落点解析
    const webModeLanding = resolveNavigationLanding(categories, {
      mode: 'web',
      q: 'cloudflare',
      category: 'dev',
    });
    expect(webModeLanding.searching).toBe(false);
    expect(webModeLanding.kind).toBe('groups');
    expect(webModeLanding.root?.slug).toBe('dev');
  });
});
