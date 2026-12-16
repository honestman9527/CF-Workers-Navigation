import type { Category } from '@shared/api/types';

import { expect, it } from 'vitest';

import { buildCategoryTree, descendantTotals } from '@/features/categories/tree';

const root: Category = {
  id: 1,
  name: '开发',
  slug: 'dev',
  parentId: null,
  systemKey: null,
  icon: null,
  sortOrder: 0,
  bookmarkCount: 2,
  visibility: 'public',
  effectiveVisibility: 'public',
};

it('构建分类树保留排序与孤儿节点兜底，并汇总后代书签总数', () => {
  const categories = [
    {
      ...root,
      id: 3,
      parentId: 2,
      name: 'React',
      slug: 'react',
      effectiveVisibility: 'private' as const,
    },
    { ...root, id: 2, parentId: 1, name: '前端', slug: 'front' },
    root,
    { ...root, id: 4, parentId: 999, name: '其他', slug: 'other', sortOrder: 1 },
  ];
  const tree = buildCategoryTree(categories);
  expect(tree.map((node) => node.slug)).toEqual(['dev', 'other']);
  expect(tree[0]!.children[0]!.children[0]!.slug).toBe('react');
  expect([...descendantTotals(categories)]).toEqual([
    [3, 2],
    [2, 4],
    [1, 6],
    [4, 2],
  ]);
});
