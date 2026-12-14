import type { Tag } from '@shared/api/types';

import { ChevronDown, ChevronUp, Hash, Search, Tags, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';

import { sortTagsByPopularity } from '@/features/selection/options';
import { isComposingKey } from '@/lib/keyboard';
import { cn } from '@/lib/utils';
import { findTagMatch, isSameTag, normalizeTagSlug, resolveTagFilterSlug } from '@shared/tags';

import { FrontButton } from './controls';

const UNTAGGED_VALUE = '__untagged__';
const MAX_QUICK_TAGS = 10;
const FILTER_INPUT_THRESHOLD = 6;

type QuickChip = {
  key: string;
  kind: 'all' | 'tag' | 'untagged';
  label: string;
  count?: number;
  active: boolean;
  onActivate: () => void;
};

/** 站内模式直出式标签筛选栏：热门胶囊条 + 原地展开全部胶囊托盘（含低噪内嵌筛选）。 */
export function FrontTagFilterBar({
  tags,
  loading,
  error,
  onRetry,
  selectedTag,
  untagged,
  onChange,
}: {
  tags: Tag[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  selectedTag?: string;
  untagged?: boolean;
  onChange: (next: { tag?: string; untagged?: boolean }) => void;
}) {
  const toolbarRef = useRef<HTMLDivElement>(null);
  const expandButtonRef = useRef<HTMLButtonElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [filterDraft, setFilterDraft] = useState('');
  const [composing, setComposing] = useState(false);
  const panelId = useId();

  const supportsFocusGroup =
    typeof HTMLElement !== 'undefined' && 'focusGroup' in HTMLElement.prototype;
  const supportsScrollTimeline =
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('animation-timeline', 'scroll()');

  const sortedTags = useMemo(() => sortTagsByPopularity(tags), [tags]);

  const matchedSelected = useMemo(
    () => findTagMatch(sortedTags, selectedTag),
    [sortedTags, selectedTag],
  );

  const selectedKey = selectedTag ? resolveTagFilterSlug(selectedTag, sortedTags) : undefined;

  const { chips, hiddenCount } = useMemo(() => {
    const popular = sortedTags.filter((tag) => tag.bookmarkCount > 0).slice(0, MAX_QUICK_TAGS);
    const hasSelectedInPopular =
      selectedKey !== undefined &&
      popular.some((tag) => isSameTag(tag.slug, selectedKey) || isSameTag(tag.name, selectedKey));

    const quickTags =
      selectedKey && !hasSelectedInPopular
        ? [
            {
              slug: selectedKey,
              name: matchedSelected?.name ?? selectedTag ?? selectedKey,
              bookmarkCount: matchedSelected?.bookmarkCount,
            },
            ...popular,
          ]
        : popular;

    const allChip: QuickChip = {
      key: 'all',
      kind: 'all',
      label: '全部',
      active: !selectedTag && !untagged,
      onActivate: () => onChange({ tag: undefined, untagged: undefined }),
    };

    const untaggedChip: QuickChip = {
      key: UNTAGGED_VALUE,
      kind: 'untagged',
      label: '无标签',
      active: Boolean(untagged && !selectedTag),
      onActivate: () =>
        onChange(
          untagged && !selectedTag
            ? { tag: undefined, untagged: undefined }
            : { tag: undefined, untagged: true },
        ),
    };

    const tagChips: QuickChip[] = quickTags.map((tag) => {
      const active =
        selectedKey !== undefined &&
        (isSameTag(tag.slug, selectedKey) || isSameTag(tag.name, selectedKey));
      return {
        key: `tag:${tag.slug}`,
        kind: 'tag',
        label: tag.name,
        count: tag.bookmarkCount,
        active,
        onActivate: () =>
          onChange(
            active
              ? { tag: undefined, untagged: undefined }
              : { tag: tag.slug, untagged: undefined },
          ),
      };
    });

    const visibleTagSlugs = new Set(
      quickTags.map((item) => normalizeTagSlug(item.slug) || item.slug.toLocaleLowerCase()),
    );
    const hidden = sortedTags.filter(
      (item) => !visibleTagSlugs.has(normalizeTagSlug(item.slug) || item.slug.toLocaleLowerCase()),
    ).length;

    return {
      chips:
        untagged && !selectedTag
          ? [allChip, untaggedChip, ...tagChips]
          : [allChip, ...tagChips, untaggedChip],
      hiddenCount: hidden,
    };
  }, [sortedTags, matchedSelected, selectedKey, selectedTag, untagged, onChange]);

  const filteredTags = useMemo(() => {
    const terms = filterDraft.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return sortedTags;
    return sortedTags.filter((tag) => {
      const haystack = `${tag.name} ${tag.slug}`.toLocaleLowerCase();
      return terms.every((term) => haystack.includes(term));
    });
  }, [sortedTags, filterDraft]);

  const showExpandButton = sortedTags.length > 0 && (hiddenCount > 0 || expanded);
  const activeChipKey = chips.find((chip) => chip.active)?.key ?? 'all';
  const tabStopKey =
    focusedKey && chips.some((chip) => chip.key === focusedKey) ? focusedKey : activeChipKey;

  useEffect(() => {
    if (!selectedTag && !untagged) return;
    buttonRefs.current.get(activeChipKey)?.scrollIntoView?.({
      block: 'nearest',
      inline: 'nearest',
    });
  }, [activeChipKey, selectedTag, untagged]);

  useEffect(() => {
    const scroller = toolbarRef.current;
    if (!scroller || supportsScrollTimeline || typeof IntersectionObserver === 'undefined') return;
    const buttons = [...scroller.querySelectorAll('button')];
    const first = buttons[0];
    const last = buttons[buttons.length - 1];
    if (!first || !last || first === last) {
      scroller.classList.remove('has-more-start', 'has-more-end');
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === first) {
            scroller.classList.toggle('has-more-start', entry.intersectionRatio < 1);
          } else if (entry.target === last) {
            scroller.classList.toggle('has-more-end', entry.intersectionRatio < 1);
          }
        }
      },
      { root: scroller, threshold: 1, rootMargin: '1px' },
    );

    observer.observe(first);
    observer.observe(last);
    return () => {
      observer.disconnect();
      scroller.classList.remove('has-more-start', 'has-more-end');
    };
  }, [chips, supportsScrollTimeline]);

  function toggleExpanded(next: boolean) {
    setExpanded(next);
    if (!next) {
      setFilterDraft('');
    } else if (sortedTags.length > FILTER_INPUT_THRESHOLD) {
      requestAnimationFrame(() => filterInputRef.current?.focus());
    }
  }

  function collapseTray(restoreFocus = false) {
    setExpanded(false);
    setFilterDraft('');
    if (restoreFocus) {
      requestAnimationFrame(() => expandButtonRef.current?.focus());
    }
  }

  return (
    <div className="flex w-full flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
        <div
          ref={toolbarRef}
          role="toolbar"
          aria-label="快捷标签筛选"
          {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
          onKeyDown={(event) => {
            if (supportsFocusGroup || chips.length === 0) return;
            if (
              event.key !== 'ArrowRight' &&
              event.key !== 'ArrowLeft' &&
              event.key !== 'Home' &&
              event.key !== 'End'
            ) {
              return;
            }
            event.preventDefault();
            const currentIndex = Math.max(
              0,
              chips.findIndex((chip) => chip.key === tabStopKey),
            );
            const rtl =
              typeof getComputedStyle === 'function' && toolbarRef.current
                ? getComputedStyle(toolbarRef.current).direction === 'rtl'
                : false;
            let nextIndex = currentIndex;
            if (event.key === 'Home') {
              nextIndex = 0;
            } else if (event.key === 'End') {
              nextIndex = chips.length - 1;
            } else {
              const delta = event.key === 'ArrowRight' ? (rtl ? -1 : 1) : rtl ? 1 : -1;
              nextIndex = (currentIndex + delta + chips.length) % chips.length;
            }
            const nextChip = chips[nextIndex];
            if (!nextChip) return;
            setFocusedKey(nextChip.key);
            buttonRefs.current.get(nextChip.key)?.focus();
          }}
          className="scroll-edge-fade-x flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5"
        >
          {chips.map((chip) => (
            <button
              key={chip.key}
              ref={(node) => {
                if (node) {
                  buttonRefs.current.set(chip.key, node);
                } else {
                  buttonRefs.current.delete(chip.key);
                }
              }}
              type="button"
              aria-pressed={chip.active}
              tabIndex={supportsFocusGroup ? undefined : chip.key === tabStopKey ? 0 : -1}
              onFocus={() => {
                if (!supportsFocusGroup) setFocusedKey(chip.key);
              }}
              onClick={chip.onActivate}
              title={
                chip.kind === 'tag' && chip.active
                  ? `点击取消标签筛选：${chip.label}`
                  : chip.kind === 'tag'
                    ? `按标签筛选：${chip.label}`
                    : chip.label
              }
              className="tag-chip inline-flex min-h-8 shrink-0 cursor-pointer snap-start items-center gap-1 rounded-full border border-border bg-secondary/75 px-3 text-xs font-medium text-muted-foreground transition-colors outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:border-primary/45 aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:shadow-xs pointer-coarse:min-h-11 hover-capable:hover:border-primary/35 hover-capable:hover:bg-secondary hover-capable:hover:text-foreground"
            >
              {chip.kind === 'all' ? (
                <Tags aria-hidden="true" className="size-3.5 shrink-0 opacity-75" />
              ) : chip.kind === 'tag' ? (
                <Hash aria-hidden="true" className="size-3 shrink-0 opacity-75" />
              ) : null}
              <span className="max-w-32 truncate">{chip.label}</span>
              {chip.count !== undefined ? (
                <span className="text-[11px] tabular-nums opacity-75">
                  {chip.count}
                  <span className="sr-only"> 条书签</span>
                </span>
              ) : null}
            </button>
          ))}
        </div>

        {showExpandButton ? (
          <button
            ref={expandButtonRef}
            type="button"
            aria-expanded={expanded}
            aria-controls={panelId}
            disabled={loading && tags.length === 0}
            onClick={() => toggleExpanded(!expanded)}
            className={cn(
              'tag-chip inline-flex min-h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-50 pointer-coarse:min-h-11',
              expanded
                ? 'border-primary/45 bg-accent text-primary'
                : 'border-border bg-background/80 text-muted-foreground hover-capable:hover:border-primary/35 hover-capable:hover:text-foreground',
            )}
          >
            <span>{expanded ? '收起标签' : '全部标签'}</span>
            {!expanded && hiddenCount > 0 ? (
              <span className="rounded-full bg-secondary px-1.5 py-0.5 text-[11px] leading-none text-muted-foreground tabular-nums">
                +{hiddenCount}
              </span>
            ) : null}
            {expanded ? (
              <ChevronUp aria-hidden="true" className="size-3.5 shrink-0" />
            ) : (
              <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
            )}
          </button>
        ) : null}
      </div>

      {expanded ? (
        <div
          id={panelId}
          role="region"
          aria-label="全部标签"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !isComposingKey(event.nativeEvent)) {
              event.stopPropagation();
              if (filterDraft) {
                setFilterDraft('');
              } else {
                collapseTray(true);
              }
            }
          }}
          className="tag-tray-enter rounded-xl border border-border/75 bg-secondary/35 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-medium text-foreground">全部标签</span>
              <span className="text-muted-foreground tabular-nums">
                {filterDraft.trim()
                  ? `${filteredTags.length}/${sortedTags.length}`
                  : sortedTags.length}{' '}
                个
              </span>
              {selectedTag || untagged ? (
                <button
                  type="button"
                  onClick={() => onChange({ tag: undefined, untagged: undefined })}
                  className="cursor-pointer rounded-md px-1.5 py-0.5 text-[11px] text-primary transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/45 hover-capable:hover:bg-accent"
                >
                  重置筛选
                </button>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              {sortedTags.length > FILTER_INPUT_THRESHOLD ? (
                <div className="flex h-8 w-44 items-center gap-1.5 rounded-full border border-border/80 bg-background/85 px-2.5 text-xs transition-colors focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-ring/20 sm:w-52">
                  <Search aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                  <input
                    ref={filterInputRef}
                    type="search"
                    enterKeyHint="search"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    aria-label="筛选标签"
                    placeholder="筛选标签…"
                    value={filterDraft}
                    onCompositionStart={() => setComposing(true)}
                    onCompositionEnd={() => setComposing(false)}
                    onChange={(event) => setFilterDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (composing || isComposingKey(event.nativeEvent)) return;
                      if (event.key === 'Enter' && filteredTags.length > 0) {
                        event.preventDefault();
                        const first = filteredTags[0];
                        const active =
                          selectedKey !== undefined &&
                          first.slug.toLocaleLowerCase() === selectedKey.toLocaleLowerCase();
                        onChange(
                          active
                            ? { tag: undefined, untagged: undefined }
                            : { tag: first.slug, untagged: undefined },
                        );
                      }
                    }}
                    className="min-w-0 flex-1 bg-transparent text-xs text-foreground outline-none placeholder:text-muted-foreground"
                  />
                  {filterDraft ? (
                    <button
                      type="button"
                      aria-label="清空标签筛选"
                      onClick={() => {
                        setFilterDraft('');
                        filterInputRef.current?.focus();
                      }}
                      className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:text-foreground"
                    >
                      <X aria-hidden="true" className="size-3" />
                    </button>
                  ) : null}
                </div>
              ) : null}
              <button
                type="button"
                onClick={() => collapseTray(true)}
                className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full px-2.5 text-xs text-muted-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/45 hover-capable:hover:bg-secondary hover-capable:hover:text-foreground"
              >
                <span>收起</span>
                <ChevronUp aria-hidden="true" className="size-3.5" />
              </button>
            </div>
          </div>

          <div className="scrollbar-safe flex max-h-52 flex-wrap gap-1.5 overflow-y-auto pt-2.5">
            {filteredTags.length > 0 ? (
              filteredTags.map((tag) => {
                const active =
                  selectedKey !== undefined &&
                  (isSameTag(tag.slug, selectedKey) || isSameTag(tag.name, selectedKey));
                return (
                  <button
                    key={tag.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      onChange(
                        active
                          ? { tag: undefined, untagged: undefined }
                          : { tag: tag.slug, untagged: undefined },
                      )
                    }
                    title={
                      active
                        ? `点击取消标签筛选：${tag.name}`
                        : `按标签筛选：${tag.name}（${tag.bookmarkCount} 条）`
                    }
                    className="tag-chip inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full border border-border/80 bg-background/80 px-2.5 text-xs font-medium text-muted-foreground transition-colors outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-pressed:border-primary/45 aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:shadow-xs pointer-coarse:min-h-10 hover-capable:hover:border-primary/35 hover-capable:hover:bg-background hover-capable:hover:text-foreground"
                  >
                    <Hash aria-hidden="true" className="size-3 shrink-0 opacity-75" />
                    <span className="max-w-36 truncate">{tag.name}</span>
                    <span className="text-[11px] tabular-nums opacity-75">
                      {tag.bookmarkCount}
                      <span className="sr-only"> 条书签</span>
                    </span>
                  </button>
                );
              })
            ) : (
              <div className="flex w-full items-center justify-between gap-2 py-2 text-xs text-muted-foreground">
                <span>没有匹配「{filterDraft.trim()}」的标签</span>
                <button
                  type="button"
                  onClick={() => {
                    setFilterDraft('');
                    filterInputRef.current?.focus();
                  }}
                  className="cursor-pointer rounded-md px-2 py-1 text-primary hover:bg-accent"
                >
                  清空筛选
                </button>
              </div>
            )}
          </div>
        </div>
      ) : null}

      {error ? (
        <span role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive">
          <span>{error}</span>
          <FrontButton onClick={onRetry} className="min-h-8 px-2.5 text-xs pointer-coarse:min-h-11">
            重试标签
          </FrontButton>
        </span>
      ) : null}
    </div>
  );
}
