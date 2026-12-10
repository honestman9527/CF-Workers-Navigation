import type { Category } from '@shared/api/types';

import { Check, FolderInput, FolderTree, LockKeyhole } from 'lucide-react';
import { useMemo, useState, type RefObject } from 'react';

import { Button } from '@/components/ui/button';
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/lib/utils';

import { categoryIcon } from './icons';

/** 支持独立按钮或分类操作菜单控制的一级目标移动浮层（最多两层，仅列出合法一级目标）。 */
export function CategoryMovePicker({
  categories,
  excludedIds,
  value,
  disabled = false,
  onChange,
  open: controlledOpen,
  onOpenChange,
  anchorRef,
}: {
  categories: Category[];
  excludedIds: ReadonlySet<number>;
  value: number | null;
  disabled?: boolean;
  onChange: (parentId: number | null) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  anchorRef?: RefObject<HTMLElement | null>;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = controlledOpen ?? localOpen;
  function changeOpen(next: boolean) {
    if (next && disabled) return;
    if (controlledOpen === undefined) setLocalOpen(next);
    onOpenChange?.(next);
  }
  const availableRoots = useMemo(
    () =>
      categories
        .filter((category) => !excludedIds.has(category.id) && category.parentId === null)
        .toSorted((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
    [categories, excludedIds],
  );
  const selected =
    value === null ? undefined : categories.find((category) => category.id === value);
  function select(parentId: number | null) {
    if (disabled) return;
    onChange(parentId);
    changeOpen(false);
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      {!anchorRef ? (
        <PopoverTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={disabled}
              aria-label={`调整父分类（当前：${selected ? selected.name : '根目录'}）`}
            />
          }
        >
          <FolderInput aria-hidden="true" />
        </PopoverTrigger>
      ) : null}
      <PopoverContent
        anchor={anchorRef}
        finalFocus={anchorRef}
        align="end"
        className="scrollbar-safe max-h-(--available-height) w-64 max-w-[calc(100vw-2rem)] overflow-y-auto"
      >
        <PopoverTitle>移动到</PopoverTitle>
        <PopoverDescription>
          最多两层。含子分类的分类只能移到根目录；移动会重新计算权限，移出私有分类可能公开内容。
        </PopoverDescription>
        <Button
          variant="ghost"
          className={cn(
            'w-full justify-start',
            value === null && 'bg-accent font-medium text-primary',
          )}
          disabled={disabled}
          onClick={() => select(null)}
        >
          <FolderTree aria-hidden="true" data-icon="inline-start" />
          <span className="flex-1 text-left">根目录</span>
          {value === null ? <Check aria-hidden="true" className="size-4 text-primary" /> : null}
        </Button>
        {availableRoots.length > 0 ? (
          <>
            <Separator />
            <div className="scrollbar-safe flex max-h-72 flex-col gap-0.5 overflow-y-auto">
              {availableRoots.map((root) => {
                const Icon = categoryIcon(root.icon);
                const isSelected = value === root.id;
                return (
                  <Button
                    key={root.id}
                    type="button"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => select(root.id)}
                    className={cn(
                      'w-full justify-start gap-2',
                      isSelected && 'bg-accent font-medium text-primary',
                    )}
                  >
                    <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-left">{root.name}</span>
                    {root.effectiveVisibility === 'private' ? (
                      <LockKeyhole
                        aria-label="仅登录可见"
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                    ) : null}
                    <span className="shrink-0 text-xs text-muted-foreground">1 级</span>
                    {isSelected ? (
                      <Check aria-hidden="true" className="size-4 shrink-0 text-primary" />
                    ) : null}
                  </Button>
                );
              })}
            </div>
          </>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
