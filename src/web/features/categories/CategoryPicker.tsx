import type { Category } from '@shared/api/types';

import { CategoryTreeSelect, type CategoryVirtualItem } from './CategoryTreeSelect';

const UNCATEGORIZED_ITEM: readonly CategoryVirtualItem[] = [
  { id: 'uncategorized', label: '未分类', position: 'top' },
];

/** 表单分类单选：直接消费领域分类列表并按数值主键受控。 */
export function CategoryPicker({
  categories,
  value,
  onChange,
  disabled,
  id,
}: {
  categories: Category[];
  value: number | null;
  onChange: (id: number | null) => void;
  disabled?: boolean;
  id?: string;
}) {
  return (
    <CategoryTreeSelect
      id={id}
      disabled={disabled}
      categories={categories}
      selected={
        value !== null
          ? { kind: 'categoryId', id: value }
          : { kind: 'virtual', id: 'uncategorized' }
      }
      virtualItems={UNCATEGORIZED_ITEM}
      onSelect={(selection) =>
        onChange(selection.kind === 'category' ? selection.category.id : null)
      }
      label="选择分类"
      placeholder="搜索分类或上级名称"
      className="mt-2 w-full"
    />
  );
}
