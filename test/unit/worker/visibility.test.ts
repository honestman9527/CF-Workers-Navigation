import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core';
import { describe, expect, it } from 'vitest';

import { bookmarks, categories } from '../../../src/worker/schema';
import {
  bookmarkEffectiveVisibility,
  categoryEffectiveVisibility,
  computeBookmarkEffectiveVisibility,
  computeCategoryEffectiveVisibility,
  joinedBookmarkEffectiveVisibility,
  joinedCategoryEffectiveVisibility,
  joinedPublicBookmarkCondition,
  joinedPublicCategoryCondition,
  publicBookmarkCondition,
  resolveCategoryDeleteSolidification,
  resolveCategoryEffectiveVisibilities,
  resolveCategoryHierarchy,
  solidifyBookmarkVisibilitySql,
  solidifyCategoryVisibilitySql,
  solidifyOptionalVisibility,
  solidifyVisibility,
} from '../../../src/worker/visibility';

const dialect = new SQLiteSyncDialect();

function renderSql(fragment: Parameters<SQLiteSyncDialect['sqlToQuery']>[0]): string {
  return dialect.sqlToQuery(fragment).sql;
}

describe('explicit parameterized visibility SQL builders', () => {
  it('binds caller-provided table aliases instead of hardcoding bare aliases', () => {
    const publicBookmark = renderSql(publicBookmarkCondition('bm'));
    expect(publicBookmark).toContain("bm.visibility = 'public'");
    expect(publicBookmark).toContain('bm.category_id IS NULL');
    expect(publicBookmark).toContain('bm.archived_at IS NULL AND bm.deleted_at IS NULL');
    expect(publicBookmark).not.toContain('b.visibility');

    const bmEff = renderSql(bookmarkEffectiveVisibility('bm'));
    expect(bmEff).toContain("bm.visibility = 'private' OR bm.category_id IN");

    const catEff = renderSql(categoryEffectiveVisibility('cat'));
    expect(catEff).toContain('cat.id IN');

    const joinedCatEff = renderSql(
      joinedCategoryEffectiveVisibility({ category: 'cat', parent: 'parent_cat' }),
    );
    expect(joinedCatEff).toContain(
      "cat.visibility = 'private' OR parent_cat.visibility = 'private'",
    );

    const joinedBmEff = renderSql(
      joinedBookmarkEffectiveVisibility({
        bookmark: 'bm',
        category: 'cat',
        parent: 'parent_cat',
      }),
    );
    expect(joinedBmEff).toContain(
      "bm.visibility = 'private' OR cat.visibility = 'private' OR parent_cat.visibility = 'private'",
    );

    const joinedPublicCat = renderSql(
      joinedPublicCategoryCondition({ category: 'cat', parent: 'parent_cat' }),
    );
    expect(joinedPublicCat).toContain(
      "cat.visibility = 'public' AND (parent_cat.id IS NULL OR parent_cat.visibility = 'public')",
    );

    const joinedPublicBm = renderSql(
      joinedPublicBookmarkCondition({ bookmark: 'bm', category: 'cat', parent: 'parent_cat' }),
    );
    expect(joinedPublicBm).toContain("bm.visibility = 'public'");
    expect(joinedPublicBm).toContain('cat.id IS NULL OR');
    expect(joinedPublicBm).toContain("cat.visibility = 'public'");
    expect(joinedPublicBm).toContain("parent_cat.visibility = 'public'");

    const catSolidify = renderSql(
      solidifyCategoryVisibilitySql(categories.id, categories.visibility),
    );
    expect(catSolidify).toContain('CASE WHEN "categories"."id" IN');
    const bmSolidify = renderSql(
      solidifyBookmarkVisibilitySql(bookmarks.categoryId, bookmarks.visibility),
    );
    expect(bmSolidify).toContain('CASE WHEN "bookmarks"."category_id" IN');
  });

  it('rejects invalid SQL aliases', () => {
    expect(() => publicBookmarkCondition('b; DROP TABLE bookmarks')).toThrow(
      /Invalid SQL identifier/,
    );
    expect(() => joinedPublicCategoryCondition({ category: 'c', parent: 'cp.id' })).toThrow(
      /Invalid SQL identifier/,
    );
  });
});

describe('pure visibility domain rules', () => {
  it('computes effective category and bookmark visibilities across two-level and deep trees', () => {
    expect(computeCategoryEffectiveVisibility('public', 'public')).toBe('public');
    expect(computeCategoryEffectiveVisibility('public', 'private')).toBe('private');
    expect(computeCategoryEffectiveVisibility('private', 'public')).toBe('private');

    expect(computeBookmarkEffectiveVisibility('public', 'public')).toBe('public');
    expect(computeBookmarkEffectiveVisibility('public', 'private')).toBe('private');
    expect(computeBookmarkEffectiveVisibility('private', 'public')).toBe('private');

    const hierarchy = resolveCategoryHierarchy([
      { key: 'root-pub', parentKey: null, visibility: 'public' },
      { key: 'mid-priv', parentKey: 'root-pub', visibility: 'private' },
      { key: 'leaf-pub', parentKey: 'mid-priv', visibility: 'public' },
      { key: 'root-priv', parentKey: null, visibility: 'private' },
      { key: 'child-of-priv', parentKey: 'root-priv', visibility: 'public' },
    ]);

    expect(hierarchy.get('root-pub')).toEqual({
      root: 'root-pub',
      depth: 1,
      effectiveVisibility: 'public',
    });
    expect(hierarchy.get('mid-priv')).toEqual({
      root: 'root-pub',
      depth: 2,
      effectiveVisibility: 'private',
    });
    expect(hierarchy.get('leaf-pub')).toEqual({
      root: 'root-pub',
      depth: 3,
      effectiveVisibility: 'private',
    });
    expect(hierarchy.get('child-of-priv')).toEqual({
      root: 'root-priv',
      depth: 2,
      effectiveVisibility: 'private',
    });

    const effectiveMap = resolveCategoryEffectiveVisibilities([
      { key: 1, parentKey: null, visibility: 'private' },
      { key: 2, parentKey: 1, visibility: 'public' },
      { key: 3, parentKey: null, visibility: 'public' },
    ]);
    expect(effectiveMap.get(1)).toBe('private');
    expect(effectiveMap.get(2)).toBe('private');
    expect(effectiveMap.get(3)).toBe('public');
  });

  it('solidifies visibility when leaving private ancestry and preserves explicit settings otherwise', () => {
    // 继承私有迁移到公开目标 -> 固化为显式私有
    expect(
      solidifyVisibility({
        currentVisibility: 'public',
        sourceEffectiveVisibility: 'private',
        targetParentEffectiveVisibility: 'public',
      }),
    ).toBe('private');
    // 继承私有迁移到未分类（null）-> 固化为显式私有
    expect(
      solidifyVisibility({
        currentVisibility: 'public',
        sourceEffectiveVisibility: 'private',
        targetParentEffectiveVisibility: null,
      }),
    ).toBe('private');
    // 继承私有迁移到仍受私有保护的目标 -> 保留原显式公开
    expect(
      solidifyVisibility({
        currentVisibility: 'public',
        sourceEffectiveVisibility: 'private',
        targetParentEffectiveVisibility: 'private',
      }),
    ).toBe('public');
    // 显式私有迁移到私有目标 -> 保留显式私有
    expect(
      solidifyVisibility({
        currentVisibility: 'private',
        sourceEffectiveVisibility: 'private',
        targetParentEffectiveVisibility: 'private',
      }),
    ).toBe('private');

    // 可选可见性固化（增量更新）
    expect(
      solidifyOptionalVisibility({
        currentVisibility: undefined,
        sourceEffectiveVisibility: 'private',
        targetParentEffectiveVisibility: 'public',
      }),
    ).toBe('private');
    expect(
      solidifyOptionalVisibility({
        currentVisibility: undefined,
        sourceEffectiveVisibility: 'public',
        targetParentEffectiveVisibility: 'public',
      }),
    ).toBeUndefined();
    expect(
      solidifyOptionalVisibility({
        currentVisibility: undefined,
        fallbackVisibility: 'public',
        sourceEffectiveVisibility: 'private',
        targetParentEffectiveVisibility: 'private',
      }),
    ).toBe('public');

    // 删除分类固化决策
    expect(resolveCategoryDeleteSolidification('private', null)).toEqual({
      solidifyChildren: true,
      solidifyBookmarks: true,
    });
    expect(resolveCategoryDeleteSolidification('private', 'private')).toEqual({
      solidifyChildren: false,
      solidifyBookmarks: true,
    });
    expect(resolveCategoryDeleteSolidification('public', null)).toEqual({
      solidifyChildren: false,
      solidifyBookmarks: false,
    });
  });
});
