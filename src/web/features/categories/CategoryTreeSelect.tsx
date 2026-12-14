import type { KeyboardEvent, ReactNode, RefObject } from 'react';

import type { Category } from '@shared/api/types';

import { Popover } from '@base-ui/react/popover';
import { Check, ChevronDown, ChevronRight, LockKeyhole, Search } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isComposingKey } from '@/lib/keyboard';
import { cn } from '@/lib/utils';

import { buildCategoryTree, type CategoryNode } from './tree';

export type CategoryVirtualItem = {
  id: string;
  label: string;
  position?: 'top' | 'bottom';
  disabled?: boolean;
  hint?: string;
};

export type CategoryTreeTarget =
  | { kind: 'categoryId'; id: number }
  | { kind: 'slug'; slug: string }
  | { kind: 'virtual'; id: string };

export type CategoryTreeSelection =
  | { kind: 'category'; category: Category }
  | { kind: 'virtual'; id: string };

export type CategoryTreeSelectProps = {
  categories: Category[];
  selected?: CategoryTreeTarget;
  onSelect: (selection: CategoryTreeSelection) => void;
  virtualItems?: readonly CategoryVirtualItem[];
  label: string;
  popupLabel?: string;
  treeLabel?: string;
  placeholder: string;
  emptyText?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
  popupClassName?: string;
  align?: 'start' | 'center' | 'end';
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  anchorRef?: RefObject<HTMLElement | null>;
  trigger?: ReactNode;
  showLevelBadge?: boolean;
  showSelectedCheck?: boolean;
  isCategoryDisabled?: (category: Category) => boolean;
  getCategoryHint?: (category: Category) => string | undefined;
  headerSlot?: ReactNode;
  noticeSlot?: ReactNode;
  treeDescribedBy?: string;
};

type TreeRow =
  | {
      kind: 'virtual';
      key: string;
      virtual: CategoryVirtualItem;
      label: string;
      path: string;
      depth: 0;
      parentKey: undefined;
      disabled: boolean;
      hint?: string;
      hasChildren: false;
    }
  | {
      kind: 'category';
      key: string;
      category: Category;
      label: string;
      path: string;
      depth: 0 | 1;
      parentKey: string | undefined;
      parentId: number | null;
      private: boolean;
      disabled: boolean;
      hint?: string;
      hasChildren: boolean;
    };

function matchesQuery(text: string, query: string): boolean {
  const haystack = text.toLocaleLowerCase();
  return query
    .trim()
    .toLocaleLowerCase()
    .split(/\s+/)
    .every((word) => haystack.includes(word));
}

function buildRows(
  roots: CategoryNode[],
  virtualItems: readonly CategoryVirtualItem[],
  isCategoryDisabled?: (category: Category) => boolean,
  getCategoryHint?: (category: Category) => string | undefined,
): TreeRow[] {
  const topVirtual: TreeRow[] = [];
  const bottomVirtual: TreeRow[] = [];
  for (const item of virtualItems) {
    const row: TreeRow = {
      kind: 'virtual',
      key: `virtual:${item.id}`,
      virtual: item,
      label: item.label,
      path: item.label,
      depth: 0,
      parentKey: undefined,
      disabled: Boolean(item.disabled),
      hint: item.hint,
      hasChildren: false,
    };
    if (item.position === 'bottom') bottomVirtual.push(row);
    else topVirtual.push(row);
  }

  const categoryRows: TreeRow[] = [];
  for (const root of roots) {
    const rootKey = `cat:${root.id}`;
    categoryRows.push({
      kind: 'category',
      key: rootKey,
      category: root,
      label: root.name,
      path: root.name,
      depth: 0,
      parentKey: undefined,
      parentId: null,
      private: root.effectiveVisibility === 'private',
      disabled: Boolean(isCategoryDisabled?.(root)),
      hint: getCategoryHint?.(root),
      hasChildren: root.children.length > 0,
    });
    for (const child of root.children) {
      categoryRows.push({
        kind: 'category',
        key: `cat:${child.id}`,
        category: child,
        label: child.name,
        path: `${root.name} / ${child.name}`,
        depth: 1,
        parentKey: rootKey,
        parentId: root.id,
        private: child.effectiveVisibility === 'private',
        disabled: Boolean(isCategoryDisabled?.(child)),
        hint: getCategoryHint?.(child),
        hasChildren: false,
      });
    }
  }

  return [...topVirtual, ...categoryRows, ...bottomVirtual];
}

function resolveSelectedKey(rows: TreeRow[], selected?: CategoryTreeTarget): string | undefined {
  if (!selected) return undefined;
  if (selected.kind === 'virtual') return `virtual:${selected.id}`;
  if (selected.kind === 'categoryId') return `cat:${selected.id}`;
  const matched = rows.find(
    (row) => row.kind === 'category' && row.category.slug === selected.slug,
  );
  return matched?.key;
}

/**
 * 直接消费分类领域列表的单一深层两层分类树选择面板：
 * 同时支撑表单分类选择、后台分类筛选及带快捷入口与权限提示的「复制到分类」。
 */
export function CategoryTreeSelect({
  categories,
  selected,
  onSelect,
  virtualItems = [],
  label,
  popupLabel,
  treeLabel,
  placeholder,
  emptyText = '没有匹配项，请换个关键词',
  disabled = false,
  id,
  className,
  popupClassName,
  align = 'start',
  open: controlledOpen,
  onOpenChange,
  anchorRef,
  trigger,
  showLevelBadge = true,
  showSelectedCheck = true,
  isCategoryDisabled,
  getCategoryHint,
  headerSlot,
  noticeSlot,
  treeDescribedBy,
}: CategoryTreeSelectProps) {
  const [localOpen, setLocalOpen] = useState(false);
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : localOpen;

  const roots = useMemo(() => buildCategoryTree(categories), [categories]);
  const allRows = useMemo(
    () => buildRows(roots, virtualItems, isCategoryDisabled, getCategoryHint),
    [roots, virtualItems, isCategoryDisabled, getCategoryHint],
  );
  const selectedKey = useMemo(() => resolveSelectedKey(allRows, selected), [allRows, selected]);
  const selectedRow = useMemo(
    () => (selectedKey ? allRows.find((row) => row.key === selectedKey) : undefined),
    [allRows, selectedKey],
  );

  function changeOpen(next: boolean) {
    if (next && disabled) return;
    if (!isControlled) setLocalOpen(next);
    onOpenChange?.(next);
  }

  const triggerNode = anchorRef ? null : trigger ? (
    <Popover.Trigger render={trigger as never} />
  ) : (
    <Popover.Trigger
      id={id}
      disabled={disabled}
      aria-label={label}
      title={selectedRow ? selectedRow.path : undefined}
      render={<Button variant="outline" size="lg" />}
      className={cn('min-h-11 min-w-0 justify-between gap-2 font-normal', className)}
    >
      <span className="min-w-0 truncate">{selectedRow ? selectedRow.path : label}</span>
      <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
    </Popover.Trigger>
  );

  return (
    <Popover.Root open={isOpen} onOpenChange={changeOpen}>
      {triggerNode}
      <Popover.Portal>
        <CategoryTreePopup
          allRows={allRows}
          selectedKey={selectedKey}
          selectedParentKey={selectedRow?.parentKey}
          onSelect={(selection) => {
            onSelect(selection);
            changeOpen(false);
          }}
          popupLabel={popupLabel ?? label}
          treeLabel={treeLabel ?? label}
          placeholder={placeholder}
          emptyText={emptyText}
          disabled={disabled}
          popupClassName={popupClassName}
          align={align}
          anchorRef={anchorRef}
          showLevelBadge={showLevelBadge}
          showSelectedCheck={showSelectedCheck}
          headerSlot={headerSlot}
          noticeSlot={noticeSlot}
          treeDescribedBy={treeDescribedBy}
        />
      </Popover.Portal>
    </Popover.Root>
  );
}

function CategoryTreePopup({
  allRows,
  selectedKey,
  selectedParentKey,
  onSelect,
  popupLabel,
  treeLabel,
  placeholder,
  emptyText,
  disabled,
  popupClassName,
  align,
  anchorRef,
  showLevelBadge,
  showSelectedCheck,
  headerSlot,
  noticeSlot,
  treeDescribedBy,
}: {
  allRows: TreeRow[];
  selectedKey?: string;
  selectedParentKey?: string;
  onSelect: (selection: CategoryTreeSelection) => void;
  popupLabel: string;
  treeLabel: string;
  placeholder: string;
  emptyText: string;
  disabled: boolean;
  popupClassName?: string;
  align: 'start' | 'center' | 'end';
  anchorRef?: RefObject<HTMLElement | null>;
  showLevelBadge: boolean;
  showSelectedCheck: boolean;
  headerSlot?: ReactNode;
  noticeSlot?: ReactNode;
  treeDescribedBy?: string;
}) {
  const prefix = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() =>
    selectedParentKey ? new Set([selectedParentKey]) : new Set(),
  );
  const [focusedKey, setFocusedKey] = useState<string | undefined>(selectedKey);

  const byKey = useMemo(() => new Map(allRows.map((row) => [row.key, row])), [allRows]);
  const searching = Boolean(query.trim());

  const visibleRows = useMemo(() => {
    if (searching) {
      const included = new Set<string>();
      for (const row of allRows) {
        if (matchesQuery(row.path, query)) {
          included.add(row.key);
          if (row.parentKey) included.add(row.parentKey);
        }
      }
      return allRows.filter((row) => included.has(row.key));
    }
    return allRows.filter((row) => !row.parentKey || expanded.has(row.parentKey));
  }, [allRows, query, searching, expanded]);

  const positions = useMemo(() => {
    const groups = new Map<string | undefined, TreeRow[]>();
    for (const row of visibleRows) {
      const siblings = groups.get(row.parentKey) ?? [];
      siblings.push(row);
      groups.set(row.parentKey, siblings);
    }
    return new Map(
      [...groups.values()].flatMap((siblings) =>
        siblings.map(
          (row, index) => [row.key, { index: index + 1, size: siblings.length }] as const,
        ),
      ),
    );
  }, [visibleRows]);

  const activeKey = visibleRows.some((row) => row.key === focusedKey)
    ? focusedKey
    : visibleRows[0]?.key;

  const itemId = (row: TreeRow) => `${prefix}-${encodeURIComponent(row.key)}`;

  function focusRow(row?: TreeRow) {
    if (!row) return;
    setFocusedKey(row.key);
    document.getElementById(itemId(row))?.focus();
  }

  function toggleRow(row: TreeRow) {
    if (searching || !row.hasChildren) return;
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(row.key)) next.delete(row.key);
      else next.add(row.key);
      return next;
    });
    setFocusedKey(row.key);
  }

  function selectRow(row: TreeRow) {
    if (disabled || row.disabled) return;
    if (row.kind === 'category') {
      onSelect({ kind: 'category', category: row.category });
    } else {
      onSelect({ kind: 'virtual', id: row.virtual.id });
    }
  }

  function handleKeyDown(event: KeyboardEvent, row: TreeRow) {
    if (isComposingKey(event.nativeEvent)) return;
    const index = visibleRows.findIndex((item) => item.key === row.key);
    switch (event.key) {
      case 'ArrowDown':
        focusRow(visibleRows[Math.min(visibleRows.length - 1, index + 1)]);
        break;
      case 'ArrowUp':
        focusRow(visibleRows[Math.max(0, index - 1)]);
        break;
      case 'Home':
        focusRow(visibleRows[0]);
        break;
      case 'End':
        focusRow(visibleRows[visibleRows.length - 1]);
        break;
      case 'ArrowRight':
        if (!row.hasChildren) return;
        if (!searching && !expanded.has(row.key)) toggleRow(row);
        else focusRow(visibleRows.find((item) => item.parentKey === row.key));
        break;
      case 'ArrowLeft':
        if (!searching && expanded.has(row.key)) toggleRow(row);
        else focusRow(row.parentKey ? byKey.get(row.parentKey) : undefined);
        break;
      case 'Enter':
      case ' ':
        selectRow(row);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <Popover.Positioner
      anchor={anchorRef}
      align={align}
      sideOffset={6}
      className="z-50 max-w-[calc(100dvw-1.5rem)]"
    >
      <Popover.Popup
        aria-label={popupLabel}
        initialFocus={inputRef}
        finalFocus={anchorRef}
        className={cn(
          'glass-surface overlay-popup flex max-h-(--available-height) w-[min(max(18rem,var(--anchor-width)),calc(100dvw-1.5rem))] max-w-[calc(100dvw-1.5rem)] origin-(--transform-origin) flex-col overflow-hidden rounded-2xl border border-border bg-popover p-2 text-popover-foreground shadow-xl outline-none',
          popupClassName,
        )}
      >
        {headerSlot}
        <div className="relative mb-2">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground"
          />
          <Input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label={placeholder}
            placeholder={placeholder}
            className="h-10 pl-9"
            onKeyDown={(event) => {
              if (
                !isComposingKey(event.nativeEvent) &&
                (event.key === 'ArrowDown' || event.key === 'ArrowUp')
              ) {
                event.preventDefault();
                focusRow(
                  event.key === 'ArrowDown' ? visibleRows[0] : visibleRows[visibleRows.length - 1],
                );
              }
            }}
          />
        </div>
        {noticeSlot}
        {!visibleRows.length ? (
          <p role="status" className="p-4 text-center text-sm text-muted-foreground">
            {emptyText}
          </p>
        ) : null}
        <div
          role="tree"
          aria-label={treeLabel}
          aria-describedby={treeDescribedBy}
          className="scrollbar-safe max-h-72 min-h-0 overflow-y-auto overscroll-contain"
        >
          {visibleRows.map((row) => {
            const isExpanded = searching || expanded.has(row.key);
            const position = positions.get(row.key)!;
            const isSelected = selectedKey === row.key;
            return (
              <div
                key={row.key}
                className="flex min-h-11 items-center gap-1 rounded-md text-sm"
                style={{ paddingLeft: 4 + row.depth * 16 }}
              >
                {row.hasChildren ? (
                  <button
                    type="button"
                    tabIndex={-1}
                    aria-label={`${isExpanded ? '收起' : '展开'} ${row.label}`}
                    disabled={searching}
                    onClick={() => toggleRow(row)}
                    className="grid min-h-11 w-11 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted disabled:cursor-default"
                  >
                    <ChevronRight
                      aria-hidden="true"
                      className={cn('size-4 transition-transform', isExpanded && 'rotate-90')}
                    />
                  </button>
                ) : (
                  <span aria-hidden="true" className="w-11 shrink-0" />
                )}
                <div
                  id={itemId(row)}
                  role="treeitem"
                  tabIndex={activeKey === row.key ? 0 : -1}
                  aria-level={row.depth + 1}
                  aria-posinset={position.index}
                  aria-setsize={position.size}
                  aria-selected={isSelected}
                  aria-disabled={row.disabled ? true : undefined}
                  aria-expanded={row.hasChildren ? isExpanded : undefined}
                  title={row.path}
                  onFocus={() => setFocusedKey(row.key)}
                  onClick={() => selectRow(row)}
                  onKeyDown={(event) => handleKeyDown(event, row)}
                  className={cn(
                    'flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md py-1 pr-2 outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-inset',
                    row.disabled
                      ? 'cursor-not-allowed text-muted-foreground/60'
                      : 'cursor-pointer hover:bg-accent focus:bg-accent',
                  )}
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate">{row.label}</span>
                      {row.kind === 'category' && row.private ? (
                        <LockKeyhole
                          aria-label="仅登录可见"
                          className="size-3.5 shrink-0 text-muted-foreground"
                        />
                      ) : null}
                    </span>
                    {row.depth > 0 ? (
                      <span className="block truncate text-xs text-muted-foreground">
                        {row.path}
                      </span>
                    ) : null}
                  </span>
                  {row.hint ? (
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {row.hint}
                    </span>
                  ) : null}
                  {showLevelBadge && row.kind === 'category' ? (
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {row.depth + 1} 级
                    </span>
                  ) : null}
                  {showSelectedCheck ? (
                    <span className="grid size-4 shrink-0 place-items-center">
                      {isSelected ? <Check aria-hidden="true" className="size-4" /> : null}
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </Popover.Popup>
    </Popover.Positioner>
  );
}
