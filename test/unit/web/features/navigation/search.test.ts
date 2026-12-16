import type { Category } from '@shared/api/types';

import { afterEach, expect, it, vi } from 'vitest';

import { buildCategoryTree } from '@/features/categories/tree';
import {
  categoryPath,
  categorySectionId,
  findDefaultRoot,
} from '@/features/navigation/categoryBrowse';
import {
  legacyNavigationSearch,
  parseNavigationSearch,
  readSearchMode,
  saveSearchMode,
} from '@/features/navigation/search';

afterEach(() => {
  vi.restoreAllMocks();
});

it('模式从站内开始，记住选择；URL 解析只接受有效模式', () => {
  expect(readSearchMode()).toBe('site');
  saveSearchMode('web');
  expect(readSearchMode()).toBe('web');
  expect(
    parseNavigationSearch({ mode: 'site', q: ' 中文 ', tag: 'tools', untagged: true }),
  ).toEqual({ mode: 'site', q: '中文', tag: 'tools' });
  expect(parseNavigationSearch({ mode: 'invalid', q: 123, untagged: '1' })).toEqual({
    q: '123',
    untagged: true,
  });
});

it('localStorage 不可用时安全回退默认站内模式且不抛错', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });
  expect(readSearchMode()).toBe('site');
  expect(() => saveSearchMode('web')).not.toThrow();
});

it('旧链接保留搜索、引擎及分类筛选，去掉旧分页与未知参数', () => {
  expect(legacyNavigationSearch({ q: '导航', engine: 'bing', page: 4 }, 'web')).toEqual({
    mode: 'web',
    q: '导航',
    engine: 'bing',
  });
  expect(
    legacyNavigationSearch({ category: '工具', tag: '开发', q: 'React', pageSize: 96 }, 'site'),
  ).toEqual({ mode: 'site', category: '工具', tag: '开发', q: 'React' });
});

it('按可见分类树解析分类路径、默认常用入口与分区锚点 ID', () => {
  const roots = buildCategoryTree([
    { id: 1, name: '工具', slug: 'tools', parentId: null, systemKey: null, sortOrder: 0 },
    { id: 2, name: '前端', slug: 'frontend', parentId: 1, systemKey: null, sortOrder: 0 },
    { id: 3, name: '阅读', slug: 'reading', parentId: null, systemKey: null, sortOrder: 1 },
    { id: 4, name: '前端', slug: 'frontend-reading', parentId: 3, systemKey: null, sortOrder: 0 },
    { id: 5, name: '常用', slug: 'common', parentId: null, systemKey: 'common', sortOrder: 2 },
  ] as Category[]);
  expect(categoryPath(roots, 'frontend-reading').map((item) => item.slug)).toEqual([
    'reading',
    'frontend-reading',
  ]);
  expect(categoryPath(roots, 'private-hidden')).toEqual([]);
  expect(categoryPath(roots, 'frontend').map((item) => item.slug)).toEqual(['tools', 'frontend']);
  expect(findDefaultRoot(roots)?.slug).toBe('common');
  expect(categorySectionId('frontend')).toBe('section-category-frontend');
});
