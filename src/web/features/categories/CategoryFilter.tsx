import type { Category } from '@shared/api/types';

import { useMemo } from 'react';

import { UNCATEGORIZED_SLUG } from '@shared/api/types';

import {
  CategoryTreeSelect,
  type CategoryTreeTarget,
  type CategoryVirtualItem,
} from './CategoryTreeSelect';

const ALL_CATEGORIES_ID = '__all__';

/** 后台分类筛选：直接消费领域分类列表，原生支持「全部分类」「未分类」及临时缺失筛选值保留。 */
export function CategoryFilter({
  categories,
  selectedSlug,
  onSelect,
  disabled = false,
}: {
  categories: Category[];
  selectedSlug?: string;
  onSelect: (slug: string | undefined) => void;
  disabled?: boolean;
}) {
  const { virtualItems, selected } = useMemo<{
    virtualItems: CategoryVirtualItem[];
    selected: CategoryTreeTarget;
  }>(() => {
    const items: CategoryVirtualItem[] = [
      { id: ALL_CATEGORIES_ID, label: '全部分类', position: 'top' },
      { id: UNCATEGORIZED_SLUG, label: '未分类', position: 'top' },
    ];
    if (!selectedSlug) {
      return { virtualItems: items, selected: { kind: 'virtual', id: ALL_CATEGORIES_ID } };
    }
    if (selectedSlug === UNCATEGORIZED_SLUG) {
      return { virtualItems: items, selected: { kind: 'virtual', id: UNCATEGORIZED_SLUG } };
    }
    const exists = categories.some((category) => category.slug === selectedSlug);
    if (exists) {
      return { virtualItems: items, selected: { kind: 'slug', slug: selectedSlug } };
    }
    items.push({
      id: selectedSlug,
      label: `当前选择：${selectedSlug}`,
      position: 'bottom',
    });
    return { virtualItems: items, selected: { kind: 'virtual', id: selectedSlug } };
  }, [categories, selectedSlug]);

  return (
    <CategoryTreeSelect
      categories={categories}
      selected={selected}
      virtualItems={virtualItems}
      onSelect={(selection) => {
        if (selection.kind === 'category') {
          onSelect(selection.category.slug);
        } else {
          onSelect(selection.id === ALL_CATEGORIES_ID ? undefined : selection.id);
        }
      }}
      getCategoryHint={(category) => `直属 ${category.bookmarkCount}`}
      disabled={disabled}
      label="筛选分类"
      placeholder="搜索分类或上级名称"
      className="max-w-full sm:max-w-64"
    />
  );
}
