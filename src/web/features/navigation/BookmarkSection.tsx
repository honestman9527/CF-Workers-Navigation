import type { ViewDensity } from '@shared';
import type { CSSProperties } from 'react';

import type { CategoryNode } from '@/features/categories/tree';
import type { Bookmark, Category, Tag } from '@shared/api/types';

import type { BookmarkFeedCache } from './bookmarkFeedCache';
import type { BookmarkFeed } from './useBookmarkFeed';

import { Popover } from '@base-ui/react/popover';
import {
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Folder,
  GripVertical,
  Hash,
  Inbox,
  LockKeyhole,
  Plus,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import { api, ApiError } from '@/api/client';
import { ImageWithFallback } from '@/components/ImageWithFallback';
import { TooltipHint, TooltipProvider } from '@/components/ui/tooltip';
import { categoryIcon } from '@/features/categories/icons';
import { bookmarkIconSrc, firstGlyph } from '@/lib/iconCache';
import { sameIdOrder, useSortableList } from '@/lib/sortable';
import { cn } from '@/lib/utils';
import { domainOf } from '@shared/search';

import { BookmarkCardMenu } from './BookmarkCardMenu';
import { categorySectionId } from './categoryBrowse';
import { FrontButton } from './controls';

export type BookmarkActions = {
  authed: boolean;
  density?: ViewDensity;
  pendingIds: ReadonlySet<number>;
  categories: Category[];
  tags?: Tag[];
  activeTag?: string;
  cache: BookmarkFeedCache;
  onCreate?: (categoryId: number | null) => void;
  onPreloadEditor?: () => void;
  onEdit: (bookmark: Bookmark) => void;
  onCopy: (bookmark: Bookmark, categoryId: number | null) => Promise<boolean> | void;
  onDelete?: (bookmark: Bookmark) => void;
  onSelectTag?: (tag: string) => void;
  onSelectCategory?: (slug: string) => void;
  onNotice?: (message: string) => void;
  onUnauthorized?: () => void;
};

export function CategoryAddButton({
  label,
  onPreload,
  onClick,
}: {
  label: string;
  onPreload?: () => void;
  onClick: () => void;
}) {
  return (
    <FrontButton
      tone="subtle"
      aria-label={label}
      title={label}
      onPointerEnter={onPreload}
      onFocus={onPreload}
      onClick={onClick}
      className="min-h-8 gap-1 rounded-lg px-2.5 text-xs text-primary pointer-coarse:min-h-11"
    >
      <Plus aria-hidden="true" className="size-3.5" />
      <span>添加</span>
    </FrontButton>
  );
}

function isTagSelected(tagName: string, activeTag?: string, allTags?: Tag[]): boolean {
  if (!activeTag) return false;
  const normalizedActive = activeTag.toLocaleLowerCase();
  const normalizedTag = tagName.toLocaleLowerCase();
  if (normalizedTag === normalizedActive) return true;
  const matched = allTags?.find((item) => item.slug.toLocaleLowerCase() === normalizedActive);
  return matched ? matched.name.toLocaleLowerCase() === normalizedTag : false;
}

function ExtraTagsPopover({
  bookmarkTitle,
  extraTags,
  activeTag,
  allTags,
  onSelectTag,
}: {
  bookmarkTitle: string;
  extraTags: string[];
  activeTag?: string;
  allTags?: Tag[];
  onSelectTag?: (tag: string) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        aria-label={`查看其余 ${extraTags.length} 个标签：${bookmarkTitle}`}
        title={`查看其余 ${extraTags.length} 个标签`}
        render={<button type="button" />}
        className="inline-flex min-h-6 cursor-pointer items-center rounded-md bg-secondary/75 px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/45 hover-capable:hover:bg-secondary hover-capable:hover:text-foreground"
      >
        +{extraTags.length}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner align="start" sideOffset={6} className="z-50 max-w-[calc(100vw-2rem)]">
          <Popover.Popup
            aria-label={`更多标签：${bookmarkTitle}`}
            className="front-surface glass-surface overlay-popup flex max-h-(--available-height) max-w-[min(18rem,calc(100vw-2rem))] origin-(--transform-origin) flex-wrap gap-1.5 overflow-y-auto rounded-2xl border border-border bg-popover p-2.5 text-popover-foreground shadow-xl outline-none"
          >
            {extraTags.map((tag) => {
              const active = isTagSelected(tag, activeTag, allTags);
              return (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setOpen(false);
                    onSelectTag?.(tag);
                  }}
                  title={active ? `点击取消标签筛选：${tag}` : `按标签筛选：${tag}`}
                  className="inline-flex max-w-40 cursor-pointer items-center gap-0.5 rounded-md border border-border/80 bg-background/80 px-2 py-1 text-xs text-muted-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/45 aria-pressed:border-primary/45 aria-pressed:bg-accent aria-pressed:font-medium aria-pressed:text-primary hover-capable:hover:border-primary/40 hover-capable:hover:bg-accent hover-capable:hover:text-primary"
                >
                  <Hash aria-hidden="true" className="size-3 shrink-0 opacity-70" />
                  <span className="truncate">{tag}</span>
                </button>
              );
            })}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function SortModeToggle({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  return (
    <FrontButton
      tone={active ? 'primary' : 'subtle'}
      aria-pressed={active}
      onClick={onToggle}
      className="min-h-8 gap-1.5 rounded-lg px-2.5 text-xs pointer-coarse:min-h-11"
    >
      <ArrowUpDown aria-hidden="true" className="size-3.5" />
      <span>{active ? '完成排序' : '排序'}</span>
    </FrontButton>
  );
}

export function FeedContent({
  feed,
  actions,
  highlighted = -1,
  showCategoryBadge = true,
  eagerIcons = true,
  reorderable = false,
  sortMode = false,
  emptyMessage = '这里还没有网站',
  emptyAction,
}: {
  feed: BookmarkFeed;
  actions: BookmarkActions;
  highlighted?: number;
  showCategoryBadge?: boolean;
  eagerIcons?: boolean;
  reorderable?: boolean;
  sortMode?: boolean;
  emptyMessage?: string;
  emptyAction?: { label: string; onClick: () => void; onPreload?: () => void };
}) {
  const compact = actions.density === 'compact';
  const canReorder = Boolean(reorderable && actions.authed && feed.items.length > 1);
  const sortingActive = Boolean(canReorder && sortMode);
  const iconOnly = compact && !sortingActive;
  const gridClass = iconOnly
    ? cn(
        'grid grid-cols-[repeat(auto-fill,minmax(4.25rem,1fr))] gap-2.5',
        actions.authed && 'pointer-coarse:grid-cols-[repeat(auto-fill,minmax(5rem,1fr))]',
      )
    : compact
      ? 'grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-2.5 pointer-coarse:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))]'
      : 'grid grid-cols-1 gap-3.5 @lg:grid-cols-2 @3xl:grid-cols-3 @6xl:grid-cols-4';
  const [savingOrder, setSavingOrder] = useState(false);
  const aliveRef = useRef(true);
  const feedRef = useRef(feed);
  const actionsRef = useRef(actions);
  const baselineOrderRef = useRef<number[] | null>(null);

  useEffect(() => {
    feedRef.current = feed;
  }, [feed]);

  useEffect(() => {
    baselineOrderRef.current = null;
  }, [feed.key]);

  useEffect(() => {
    actionsRef.current = actions;
  }, [actions]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const handleOrderChange = useCallback((nextIds: number[], { commit }: { commit: boolean }) => {
    const currentFeed = feedRef.current;
    const currentIds = currentFeed.items.map((item) => item.id);
    if (!baselineOrderRef.current) {
      baselineOrderRef.current = currentIds;
    }
    currentFeed.setOrder(nextIds);
    if (!commit) {
      if (sameIdOrder(nextIds, baselineOrderRef.current)) {
        baselineOrderRef.current = null;
      }
      return;
    }

    const rollbackIds = baselineOrderRef.current;
    baselineOrderRef.current = null;
    const requestKey = currentFeed.key;
    setSavingOrder(true);
    void api
      .reorderBookmarks(nextIds)
      .then(() => {
        if (!aliveRef.current || feedRef.current.key !== requestKey) return;
        actionsRef.current.onNotice?.('排序已保存');
      })
      .catch((error: unknown) => {
        if (error instanceof ApiError && error.status === 401) {
          actionsRef.current.onUnauthorized?.();
          return;
        }
        if (!aliveRef.current || feedRef.current.key !== requestKey) return;
        feedRef.current.setOrder(rollbackIds);
        actionsRef.current.onNotice?.(error instanceof Error ? error.message : '排序保存失败');
      })
      .finally(() => {
        if (aliveRef.current) setSavingOrder(false);
      });
  }, []);

  const sortable = useSortableList({
    items: feed.items,
    enabled: sortingActive && !savingOrder && !feed.loadingMore,
    layout: 'grid',
    getLabel: (item) => item.title,
    onChangeOrder: handleOrderChange,
  });

  function applyPreset(preset: 'name' | 'createdAsc' | 'createdDesc') {
    if (!sortingActive || savingOrder || feed.loadingMore) return;
    const sorted =
      preset === 'name'
        ? feed.items.toSorted((a, b) => a.title.localeCompare(b.title, 'zh-Hans-CN') || a.id - b.id)
        : preset === 'createdAsc'
          ? feed.items.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id - b.id)
          : feed.items.toSorted((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
    const label =
      preset === 'name'
        ? '已按名称排序'
        : preset === 'createdAsc'
          ? '已按添加顺序排序'
          : '已按最新添加排序';
    sortable.animateReorder(
      sorted.map((item) => item.id),
      `${label}，共 ${sorted.length} 项`,
    );
  }

  const ListTag = canReorder ? 'ol' : 'ul';

  return (
    <div className="@container">
      {canReorder ? (
        <p role="status" className="sr-only">
          {sortable.announcement}
        </p>
      ) : null}
      {sortingActive ? (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/55 px-3 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {feed.nextCursor ? (
              <span className="text-muted-foreground">
                {feed.error
                  ? `还有未加载项，请先点击下方「重试」后再一键排序（当前已加载 ${feed.items.length} 项）`
                  : `正在加载全部书签（已加载 ${feed.items.length} 项）…`}
              </span>
            ) : (
              <>
                <span className="mr-1 text-muted-foreground">一键排序：</span>
                <FrontButton
                  tone="subtle"
                  disabled={savingOrder || feed.loadingMore}
                  onClick={() => applyPreset('name')}
                  className="min-h-8 rounded-lg px-2.5 text-xs pointer-coarse:min-h-11"
                >
                  按名称
                </FrontButton>
                <FrontButton
                  tone="subtle"
                  disabled={savingOrder || feed.loadingMore}
                  onClick={() => applyPreset('createdAsc')}
                  className="min-h-8 rounded-lg px-2.5 text-xs pointer-coarse:min-h-11"
                >
                  按添加顺序
                </FrontButton>
                <FrontButton
                  tone="subtle"
                  disabled={savingOrder || feed.loadingMore}
                  onClick={() => applyPreset('createdDesc')}
                  className="min-h-8 rounded-lg px-2.5 text-xs pointer-coarse:min-h-11"
                >
                  按最新添加
                </FrontButton>
              </>
            )}
          </div>
          <span className="text-muted-foreground">
            {savingOrder ? '保存排序中…' : '拖拽手柄或按空格使用方向键排序'}
          </span>
        </div>
      ) : null}
      {feed.loading ? (
        <div role="status" aria-label="正在加载网站" className={gridClass}>
          {Array.from({ length: compact ? 12 : 4 }, (_, index) => (
            <div
              key={index}
              className={cn(
                'rounded-2xl border border-border bg-secondary/60 motion-safe:animate-pulse',
                compact ? 'aspect-square' : 'h-[98px]',
              )}
            />
          ))}
        </div>
      ) : null}
      {feed.items.length > 0 ? (
        <TooltipProvider delay={180} closeDelay={0}>
          <ListTag
            role={canReorder ? 'list' : undefined}
            ref={canReorder ? sortable.setListRef : undefined}
            onFocus={canReorder ? sortable.onListFocus : undefined}
            className={cn(gridClass, canReorder && 'bookmark-sort-list relative')}
          >
            {feed.items.map((bookmark, index) => {
              const tags = bookmark.tags ?? [];
              const visibleTags = tags.slice(0, 3);
              const extraTags = tags.slice(3);
              const isPrivate = bookmark.effectiveVisibility === 'private';
              const privateLabel = bookmark.visibility === 'private' ? '私有' : '继承私有';
              const secondaryText = bookmark.description || domainOf(bookmark.url);
              const metaSummary = [
                ...(showCategoryBadge && bookmark.categoryName ? [bookmark.categoryName] : []),
                ...visibleTags.map((tag) => `#${tag}`),
                ...(extraTags.length > 0 ? [`+${extraTags.length}`] : []),
              ];
              const hasMetaRow =
                isPrivate || Boolean(bookmark.categoryName) || visibleTags.length > 0;
              const itemProps = canReorder ? sortable.getItemProps(bookmark.id) : undefined;
              const handleProps = sortingActive
                ? sortable.getHandleProps(bookmark, index)
                : undefined;
              const isGrabbed = sortingActive && sortable.grabbedId === bookmark.id;

              return (
                <li
                  key={bookmark.id}
                  {...itemProps}
                  data-density={compact ? 'compact' : 'comfortable'}
                  style={{ '--sibling-index': Math.min(index + 1, 12) } as CSSProperties}
                  onPointerMove={(event) => {
                    if (event.pointerType !== 'mouse' || sortable.draggingId === bookmark.id)
                      return;
                    const rect = event.currentTarget.getBoundingClientRect();
                    event.currentTarget.style.setProperty(
                      '--pointer-x',
                      `${event.clientX - rect.left}px`,
                    );
                    event.currentTarget.style.setProperty(
                      '--pointer-y',
                      `${event.clientY - rect.top}px`,
                    );
                  }}
                  className={cn(
                    'bookmark-card card-stagger-enter group relative flex min-w-0 flex-col rounded-2xl border border-border bg-background/75 shadow-2xs hover:border-primary/40 hover:bg-card hover:shadow-md dark:bg-secondary/55 dark:hover:bg-card',
                    canReorder && 'sortable-item',
                    iconOnly
                      ? 'aspect-square items-center justify-center'
                      : compact
                        ? 'justify-between gap-2 overflow-hidden p-2.5'
                        : 'justify-between gap-3 overflow-hidden p-4',
                    highlighted === index &&
                      'border-primary bg-accent ring-2 ring-primary/25 dark:bg-accent',
                  )}
                >
                  {iconOnly ? (
                    <>
                      <TooltipHint
                        enabled
                        describeTrigger
                        side="top"
                        sideOffset={8}
                        className="max-w-[min(16rem,calc(100vw-1.5rem))] flex-col items-start gap-0.5 rounded-xl px-3 py-2 text-left"
                        content={
                          <>
                            <span className="flex w-full min-w-0 items-center gap-1.5">
                              <span className="truncate text-xs leading-snug font-semibold">
                                {bookmark.title}
                              </span>
                              {isPrivate ? (
                                <span className="inline-flex shrink-0 items-center gap-0.5 rounded border border-current/25 px-1 py-0.5 text-[10px] leading-none font-medium opacity-90">
                                  <LockKeyhole aria-hidden="true" className="size-2.5" />
                                  {privateLabel}
                                </span>
                              ) : null}
                            </span>
                            <span className="line-clamp-2 w-full text-[11px] leading-snug font-normal opacity-80">
                              {secondaryText}
                            </span>
                            {metaSummary.length > 0 ? (
                              <span className="mt-0.5 line-clamp-1 w-full text-[10px] leading-snug font-normal opacity-70">
                                {metaSummary.join(' · ')}
                              </span>
                            ) : null}
                          </>
                        }
                      >
                        <a
                          href={bookmark.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={
                            isPrivate
                              ? `打开 ${bookmark.title}（${privateLabel}）`
                              : `打开 ${bookmark.title}`
                          }
                          className="flex size-full items-center justify-center rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                        >
                          <span
                            aria-hidden="true"
                            className="bookmark-card-icon grid size-10 place-items-center"
                          >
                            <ImageWithFallback
                              src={bookmarkIconSrc(bookmark)}
                              loading={eagerIcons && index < 12 ? 'eager' : 'lazy'}
                              width={32}
                              height={32}
                              className="size-8 rounded-lg object-contain"
                              fallback={
                                <span className="text-lg font-semibold text-primary">
                                  {firstGlyph(bookmark.title)}
                                </span>
                              }
                            />
                          </span>
                        </a>
                      </TooltipHint>
                      {isPrivate ? (
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute right-1.5 bottom-1.5 grid size-4.5 place-items-center rounded-md border border-primary/25 bg-accent text-primary"
                        >
                          <LockKeyhole className="size-2.5" />
                        </span>
                      ) : null}
                      {actions.authed ? (
                        <BookmarkCardMenu
                          bookmark={bookmark}
                          categories={actions.categories}
                          disabled={actions.pendingIds.has(bookmark.id)}
                          variant="icon"
                          onPreloadEditor={actions.onPreloadEditor}
                          onEdit={actions.onEdit}
                          onCopy={actions.onCopy}
                          onDelete={actions.onDelete}
                        />
                      ) : null}
                    </>
                  ) : compact ? (
                    <div className="relative min-w-0">
                      <a
                        href={bookmark.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={
                          isPrivate
                            ? `打开 ${bookmark.title}（${privateLabel}）`
                            : `打开 ${bookmark.title}`
                        }
                        className="flex flex-col items-center gap-1.5 rounded-xl px-1 py-0.5 text-center outline-none focus-visible:ring-2 focus-visible:ring-ring/45"
                      >
                        <span
                          aria-hidden="true"
                          className="bookmark-card-icon grid size-9 shrink-0 place-items-center rounded-xl border border-border bg-secondary/80 group-hover:border-primary/25 dark:bg-background/60"
                        >
                          <ImageWithFallback
                            src={bookmarkIconSrc(bookmark)}
                            loading={eagerIcons && index < 12 ? 'eager' : 'lazy'}
                            width={24}
                            height={24}
                            className="size-6 rounded-md object-contain"
                            fallback={
                              <span className="text-sm font-semibold text-primary">
                                {firstGlyph(bookmark.title)}
                              </span>
                            }
                          />
                        </span>
                        <span
                          className="w-full truncate text-xs leading-4 font-medium text-foreground transition-colors group-hover:text-primary"
                          title={bookmark.title}
                        >
                          {bookmark.title}
                        </span>
                      </a>
                      {isPrivate ? (
                        <span
                          aria-hidden="true"
                          title={
                            bookmark.visibility === 'private'
                              ? '私有书签，仅管理员可见'
                              : '受上级私有分类限制，仅管理员可见'
                          }
                          className="pointer-events-none absolute top-0.5 right-0.5 grid size-4 place-items-center rounded-md border border-primary/25 bg-accent text-primary"
                        >
                          <LockKeyhole className="size-2.5" />
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <>
                      <div className="flex min-w-0 items-start gap-1.5">
                        <a
                          href={bookmark.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={`打开 ${bookmark.title}`}
                          className="flex min-w-0 flex-1 items-start gap-3 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/45"
                        >
                          <span className="bookmark-card-icon grid size-11 shrink-0 place-items-center rounded-xl border border-border bg-secondary/80 group-hover:border-primary/25 dark:bg-background/60">
                            <ImageWithFallback
                              src={bookmarkIconSrc(bookmark)}
                              loading={eagerIcons && index < 8 ? 'eager' : 'lazy'}
                              width={24}
                              height={24}
                              className="size-6 rounded-md object-contain"
                              fallback={
                                <span className="text-base font-semibold text-primary">
                                  {firstGlyph(bookmark.title)}
                                </span>
                              }
                            />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex min-w-0 items-center gap-1.5">
                              <span
                                className="truncate text-[15px] leading-5 font-semibold text-foreground transition-colors group-hover:text-primary"
                                title={bookmark.title}
                              >
                                {bookmark.title}
                              </span>
                            </span>
                            <span
                              className="mt-1 block truncate text-xs leading-4 text-muted-foreground"
                              title={bookmark.description ?? bookmark.url}
                            >
                              {secondaryText}
                            </span>
                          </span>
                        </a>
                        {actions.authed && !sortingActive ? (
                          <BookmarkCardMenu
                            bookmark={bookmark}
                            categories={actions.categories}
                            disabled={actions.pendingIds.has(bookmark.id)}
                            variant="card"
                            onPreloadEditor={actions.onPreloadEditor}
                            onEdit={actions.onEdit}
                            onCopy={actions.onCopy}
                            onDelete={actions.onDelete}
                          />
                        ) : null}
                      </div>

                      {hasMetaRow ? (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {isPrivate ? (
                            <span
                              title={
                                bookmark.visibility === 'private'
                                  ? '私有书签，仅管理员可见'
                                  : '受上级私有分类限制，仅管理员可见'
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-primary/25 bg-accent px-1.5 py-0.5 text-[11px] font-medium text-primary"
                            >
                              <LockKeyhole aria-hidden="true" className="size-3 shrink-0" />
                              {privateLabel}
                            </span>
                          ) : null}
                          {bookmark.categoryName ? (
                            showCategoryBadge &&
                            bookmark.categorySlug &&
                            actions.onSelectCategory ? (
                              <button
                                type="button"
                                onClick={() => actions.onSelectCategory?.(bookmark.categorySlug!)}
                                title={`查看分类：${bookmark.categoryName}`}
                                className="inline-flex max-w-36 cursor-pointer items-center gap-1 rounded-md border border-border bg-secondary/80 px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/35 hover:text-foreground"
                              >
                                <Folder aria-hidden="true" className="size-3 shrink-0" />
                                <span className="truncate">{bookmark.categoryName}</span>
                              </button>
                            ) : (
                              <span
                                title={bookmark.categoryName}
                                className="inline-flex max-w-36 items-center gap-1 rounded-md bg-secondary/75 px-1.5 py-0.5 text-[11px] text-muted-foreground"
                              >
                                <Folder aria-hidden="true" className="size-3 shrink-0" />
                                <span className="truncate">{bookmark.categoryName}</span>
                              </span>
                            )
                          ) : null}
                          {visibleTags.map((tag) => {
                            const active = isTagSelected(tag, actions.activeTag, actions.tags);
                            return (
                              <button
                                key={tag}
                                type="button"
                                aria-pressed={active}
                                onClick={() => actions.onSelectTag?.(tag)}
                                title={active ? `点击取消标签筛选：${tag}` : `按标签筛选：${tag}`}
                                className="inline-flex max-w-28 cursor-pointer items-center gap-0.5 rounded-md border border-border/80 bg-background/70 px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors outline-none hover:border-primary/40 hover:bg-accent hover:text-primary focus-visible:ring-2 focus-visible:ring-ring/45 aria-pressed:border-primary/45 aria-pressed:bg-accent aria-pressed:font-medium aria-pressed:text-primary"
                              >
                                <Hash aria-hidden="true" className="size-2.5 shrink-0 opacity-70" />
                                <span className="truncate">{tag}</span>
                              </button>
                            );
                          })}
                          {extraTags.length > 0 ? (
                            <ExtraTagsPopover
                              bookmarkTitle={bookmark.title}
                              extraTags={extraTags}
                              activeTag={actions.activeTag}
                              allTags={actions.tags}
                              onSelectTag={actions.onSelectTag}
                            />
                          ) : null}
                        </div>
                      ) : null}
                    </>
                  )}

                  {sortingActive ? (
                    <div
                      className={cn(
                        'flex shrink-0 items-center gap-1 border-t border-border/70 pt-2',
                        compact ? 'justify-center' : 'justify-end',
                      )}
                    >
                      {handleProps ? (
                        <FrontButton
                          {...handleProps}
                          title="拖拽或按空格调整顺序"
                          className="drag-handle min-h-11 min-w-11 rounded-lg px-0 sm:hover-capable:min-h-8 sm:hover-capable:w-8 sm:hover-capable:min-w-8"
                        >
                          <GripVertical aria-hidden="true" className="size-3.5" />
                        </FrontButton>
                      ) : null}
                      <FrontButton
                        ref={sortable.registerMoveButton(bookmark.id, -1)}
                        className="min-h-11 min-w-11 rounded-lg px-0 sm:hover-capable:min-h-8 sm:hover-capable:w-8 sm:hover-capable:min-w-8"
                        aria-label={`前移：${bookmark.title}`}
                        title="前移一位"
                        disabled={index === 0 || savingOrder || feed.loadingMore}
                        onClick={() => sortable.moveBy(bookmark.id, -1)}
                      >
                        <ChevronLeft aria-hidden="true" className="size-3.5" />
                      </FrontButton>
                      <FrontButton
                        ref={sortable.registerMoveButton(bookmark.id, 1)}
                        className="min-h-11 min-w-11 rounded-lg px-0 sm:hover-capable:min-h-8 sm:hover-capable:w-8 sm:hover-capable:min-w-8"
                        aria-label={`后移：${bookmark.title}`}
                        title="后移一位"
                        disabled={
                          index === feed.items.length - 1 || savingOrder || feed.loadingMore
                        }
                        onClick={() => sortable.moveBy(bookmark.id, 1)}
                      >
                        <ChevronRight aria-hidden="true" className="size-3.5" />
                      </FrontButton>
                    </div>
                  ) : null}
                  {sortingActive ? (
                    <p
                      aria-hidden="true"
                      className={cn(
                        'text-[11px] text-primary',
                        compact && 'text-center',
                        isGrabbed ? 'block font-medium' : 'hidden group-focus-within:block',
                      )}
                    >
                      {isGrabbed ? '方向键移动 · 空格放置 · Esc 取消' : '空格调整顺序'}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ListTag>
        </TooltipProvider>
      ) : null}
      {feed.loaded && feed.items.length === 0 ? (
        <div className="flex flex-wrap items-center gap-3 py-3">
          <p className="text-sm text-muted-foreground">{emptyMessage}</p>
          {emptyAction ? (
            <FrontButton
              tone="subtle"
              onPointerEnter={emptyAction.onPreload}
              onFocus={emptyAction.onPreload}
              onClick={emptyAction.onClick}
              className="min-h-9 gap-1.5 rounded-lg px-3 text-xs text-primary pointer-coarse:min-h-11"
            >
              <Plus aria-hidden="true" className="size-3.5" />
              <span>{emptyAction.label}</span>
            </FrontButton>
          ) : null}
        </div>
      ) : null}
      {feed.error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 py-3 text-sm text-destructive"
        >
          <span>{feed.error}</span>
          <FrontButton onClick={feed.retry}>重试</FrontButton>
        </div>
      ) : null}
      {feed.loadingMore && !feed.error ? (
        <p role="status" className="mt-4 text-center text-xs text-muted-foreground">
          正在加载其余网站…
        </p>
      ) : null}
    </div>
  );
}

export function BookmarkSection({
  root,
  selectedSlug,
  actions,
  feed,
  searching = false,
  reorderable = false,
  highlighted,
  activeQuery,
  activeTagLabel,
  activeUntagged = false,
  onRemoveQuery,
  onRemoveTag,
  onRemoveCategory,
  onClear,
}: {
  root?: CategoryNode;
  selectedSlug?: string;
  actions: BookmarkActions;
  feed: BookmarkFeed;
  searching?: boolean;
  reorderable?: boolean;
  highlighted?: number;
  activeQuery?: string;
  activeTagLabel?: string;
  activeUntagged?: boolean;
  onRemoveQuery?: () => void;
  onRemoveTag?: () => void;
  onRemoveCategory?: () => void;
  onClear: () => void;
}) {
  const [sortMode, setSortMode] = useState(false);
  const canReorder = reorderable && actions.authed && feed.items.length > 1;
  const title = root?.name ?? (selectedSlug === 'uncategorized' ? '未分类' : '全部书签');
  const Icon = root ? categoryIcon(root.icon) : Inbox;
  const hasCategoryFilter = Boolean(root || selectedSlug === 'uncategorized');
  const showActiveChips =
    searching &&
    Boolean(
      (hasCategoryFilter && onRemoveCategory) ||
      (activeQuery && onRemoveQuery) ||
      (activeTagLabel && onRemoveTag) ||
      (activeUntagged && onRemoveTag),
    );
  return (
    <section
      id={categorySectionId(
        root?.slug ?? (selectedSlug === 'uncategorized' ? selectedSlug : undefined),
      )}
      aria-label={searching ? '站内搜索结果' : title}
      className="glass-surface rounded-2xl border border-border bg-card p-4 shadow-soft sm:p-6"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
          <h2
            tabIndex={-1}
            className="min-w-0 text-lg font-semibold tracking-tight wrap-break-word sm:text-xl"
          >
            {title}
          </h2>
          {root?.effectiveVisibility === 'private' ? (
            <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-primary/25 bg-accent px-2 py-0.5 text-xs font-medium text-primary">
              <LockKeyhole aria-hidden="true" className="size-3" />
              私有
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-2.5">
          {searching ? (
            <FrontButton tone="subtle" className="min-h-9 px-3 text-xs" onClick={onClear}>
              清除搜索与筛选
            </FrontButton>
          ) : null}
          {!searching && selectedSlug === 'uncategorized' && actions.authed && actions.onCreate ? (
            <CategoryAddButton
              label="添加书签到未分类"
              onPreload={actions.onPreloadEditor}
              onClick={() => actions.onCreate?.(null)}
            />
          ) : null}
          {canReorder ? (
            <SortModeToggle active={sortMode} onToggle={() => setSortMode((prev) => !prev)} />
          ) : null}
          {feed.loaded ? (
            <span className="rounded-lg bg-secondary/80 px-2.5 py-1 text-xs font-medium text-muted-foreground tabular-nums">
              {feed.items.length}
              {feed.nextCursor ? '+' : ''} 项
            </span>
          ) : null}
        </div>
      </div>
      {showActiveChips ? (
        <div
          role="group"
          aria-label="当前筛选条件"
          className="mb-4 flex flex-wrap items-center gap-2"
        >
          {hasCategoryFilter && onRemoveCategory ? (
            <button
              type="button"
              onClick={onRemoveCategory}
              aria-label="在全部书签中搜索"
              className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-secondary/80 px-2.5 text-xs text-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/45 pointer-coarse:min-h-9 hover-capable:hover:border-primary/40 hover-capable:hover:bg-accent"
            >
              <Folder aria-hidden="true" className="size-3 text-muted-foreground" />
              <span className="max-w-40 truncate">范围：{title}</span>
              <X aria-hidden="true" className="size-3 text-muted-foreground" />
            </button>
          ) : null}
          {activeQuery && onRemoveQuery ? (
            <button
              type="button"
              onClick={onRemoveQuery}
              aria-label="移除关键词筛选"
              className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-secondary/80 px-2.5 text-xs text-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/45 pointer-coarse:min-h-9 hover-capable:hover:border-primary/40 hover-capable:hover:bg-accent"
            >
              <span className="max-w-48 truncate">关键词：{activeQuery}</span>
              <X aria-hidden="true" className="size-3 text-muted-foreground" />
            </button>
          ) : null}
          {activeTagLabel && onRemoveTag ? (
            <button
              type="button"
              onClick={onRemoveTag}
              aria-label={`移除标签筛选：${activeTagLabel}`}
              className="inline-flex min-h-7 cursor-pointer items-center gap-1 rounded-full border border-primary/35 bg-accent px-2.5 text-xs font-medium text-primary transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/45 pointer-coarse:min-h-9 hover-capable:hover:border-primary/60"
            >
              <Hash aria-hidden="true" className="size-3 shrink-0" />
              <span className="max-w-40 truncate">{activeTagLabel}</span>
              <X aria-hidden="true" className="size-3 shrink-0" />
            </button>
          ) : null}
          {activeUntagged && onRemoveTag ? (
            <button
              type="button"
              onClick={onRemoveTag}
              aria-label="移除无标签筛选"
              className="inline-flex min-h-7 cursor-pointer items-center gap-1.5 rounded-full border border-primary/35 bg-accent px-2.5 text-xs font-medium text-primary transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/45 pointer-coarse:min-h-9 hover-capable:hover:border-primary/60"
            >
              <span>无标签</span>
              <X aria-hidden="true" className="size-3 shrink-0" />
            </button>
          ) : null}
        </div>
      ) : null}
      <FeedContent
        feed={feed}
        actions={actions}
        highlighted={searching ? highlighted : undefined}
        showCategoryBadge
        reorderable={reorderable}
        sortMode={sortMode && canReorder}
        emptyMessage={
          searching ? '没有找到匹配的网站，请调整关键词或筛选。' : '这个分类还没有网站。'
        }
        emptyAction={
          !searching && selectedSlug === 'uncategorized' && actions.authed && actions.onCreate
            ? {
                label: '添加到未分类',
                onPreload: actions.onPreloadEditor,
                onClick: () => actions.onCreate?.(null),
              }
            : undefined
        }
      />
    </section>
  );
}
