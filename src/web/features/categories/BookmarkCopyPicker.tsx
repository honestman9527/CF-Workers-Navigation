import type { RefObject } from 'react';

import type { Bookmark, Category } from '@shared/api/types';

import { CopyPlus, Star } from 'lucide-react';
import { useId, useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { UNCATEGORIZED_SLUG } from '@shared/api/types';
import { COMMON_CATEGORY_SYSTEM_KEY } from '@shared/category-rules';

import { CategoryTreeSelect, type CategoryVirtualItem } from './CategoryTreeSelect';

/** 前后台共用的「复制到分类」树形搜索浮层，复用统一两层分类树选择面板。 */
export function BookmarkCopyPicker({
  bookmark,
  categories,
  disabled = false,
  onCopy,
  open: controlledOpen,
  onOpenChange,
  anchorRef,
}: {
  bookmark: Bookmark;
  categories: Category[];
  disabled?: boolean;
  onCopy: (categoryId: number | null) => Promise<boolean> | void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  anchorRef?: RefObject<HTMLElement | null>;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : localOpen;
  const privacyNoteId = useId();

  function handleOpenChange(next: boolean) {
    if (next && disabled) return;
    if (!isControlled) setLocalOpen(next);
    onOpenChange?.(next);
  }

  const commonCategory = useMemo(
    () => categories.find((item) => item.systemKey === COMMON_CATEGORY_SYSTEM_KEY),
    [categories],
  );

  const virtualItems = useMemo<CategoryVirtualItem[]>(
    () => [
      {
        id: UNCATEGORIZED_SLUG,
        label: '未分类',
        position: 'bottom',
        disabled: bookmark.categoryId === null,
        hint: bookmark.categoryId === null ? '当前' : undefined,
      },
    ],
    [bookmark.categoryId],
  );

  const inheritedPrivate =
    bookmark.effectiveVisibility === 'private' && bookmark.visibility === 'public';

  return (
    <CategoryTreeSelect
      categories={categories}
      selected={
        bookmark.categoryId !== null
          ? { kind: 'categoryId', id: bookmark.categoryId }
          : { kind: 'virtual', id: UNCATEGORIZED_SLUG }
      }
      virtualItems={virtualItems}
      onSelect={(selection) => {
        const targetId = selection.kind === 'category' ? selection.category.id : null;
        if (targetId === bookmark.categoryId) return;
        void onCopy(targetId);
      }}
      isCategoryDisabled={(category) => category.id === bookmark.categoryId}
      getCategoryHint={(category) => (category.id === bookmark.categoryId ? '当前' : undefined)}
      open={isOpen}
      onOpenChange={handleOpenChange}
      anchorRef={anchorRef}
      align="end"
      disabled={disabled}
      label={`复制到分类：${bookmark.title}`}
      popupLabel={`复制「${bookmark.title}」到分类`}
      treeLabel="选择目标分类"
      placeholder="搜索目标分类"
      emptyText="没有匹配的分类"
      popupClassName="w-[min(19rem,calc(100vw-2rem))] max-w-[calc(100vw-2rem)]"
      showLevelBadge={false}
      showSelectedCheck={false}
      treeDescribedBy={inheritedPrivate ? privacyNoteId : undefined}
      trigger={
        <Button
          variant="ghost"
          size="icon-sm"
          disabled={disabled}
          aria-label={`复制到分类：${bookmark.title}`}
          title="复制到分类"
        >
          <CopyPlus aria-hidden="true" className="size-3.5" />
        </Button>
      }
      headerSlot={
        commonCategory && bookmark.categoryId !== commonCategory.id ? (
          <div className="mb-2 border-b border-border/70 pb-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              onClick={() => {
                handleOpenChange(false);
                void onCopy(commonCategory.id);
              }}
              className="min-h-10 w-full justify-start gap-2 rounded-xl px-2.5 text-sm font-medium text-primary hover:bg-accent hover:text-primary"
            >
              <Star aria-hidden="true" className="size-4 shrink-0" />
              <span className="truncate">复制到「{commonCategory.name}」</span>
            </Button>
          </div>
        ) : null
      }
      noticeSlot={
        inheritedPrivate ? (
          <p
            id={privacyNoteId}
            className="mb-2 rounded-xl border border-primary/20 bg-accent/60 px-2.5 py-1.5 text-xs text-primary"
          >
            当前书签继承了私有权限，复制到公开分类时将自动保持私有。
          </p>
        ) : null
      }
    />
  );
}
