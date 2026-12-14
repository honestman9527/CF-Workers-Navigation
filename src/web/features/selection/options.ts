import type { Tag } from '@shared/api/types';

/** 平级单选搜索选项数据与匹配规则（用于标签等扁平列表，与两层分类树解耦）。 */
export type SelectOption = {
  value: string;
  label: string;
  keywords?: string;
  hint?: string;
};

export type SearchSelectProps = {
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder: string;
  disabled?: boolean;
  id?: string;
  className?: string;
};

/** 按关联书签数降序排列标签，计数相同时按名称和 id 稳定排序。 */
export function sortTagsByPopularity(tags: Tag[]): Tag[] {
  return tags.toSorted(
    (a, b) =>
      b.bookmarkCount - a.bookmarkCount ||
      a.name.localeCompare(b.name, 'zh-Hans-CN') ||
      a.id - b.id,
  );
}

export function tagOptions(tags: Tag[], includeCounts = false): SelectOption[] {
  return tags.map((tag) => ({
    value: tag.slug,
    label: tag.name,
    keywords: tag.slug !== tag.name ? tag.slug : undefined,
    hint: includeCounts ? String(tag.bookmarkCount) : undefined,
  }));
}

export function optionLabel(option: SelectOption): string {
  return option.label;
}

export function matchOption(option: SelectOption, query: string): boolean {
  const haystack = [option.label, option.keywords].filter(Boolean).join(' ').toLocaleLowerCase();
  return query
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .every((word) => haystack.includes(word));
}

/** URL 或刷新期间暂时缺失的选项保留原值，不能静默切换筛选。 */
export function retainSelectedOption(options: SelectOption[], value: string): SelectOption[] {
  return options.some((option) => option.value === value)
    ? options
    : [...options, { value, label: `当前选择：${value}` }];
}
