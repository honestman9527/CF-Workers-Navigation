import type { Bookmark, BookmarkInput, BookmarkView } from '@shared/api/types';

import {
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Globe,
  GripVertical,
  Pencil,
  Plus,
  Search,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { api, ApiError } from '@/api/client';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ImageWithFallback } from '@/components/ImageWithFallback';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from '@/components/ui/pagination';
import { SearchSelect } from '@/components/ui/search-select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { pushToast } from '@/components/ui/toast';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { useAuthContext } from '@/features/auth/useAuthContext';
import { useBookmarkMutations } from '@/features/bookmarks/useBookmarkMutations';
import { PAGE_SIZES, usePagedBookmarks } from '@/features/bookmarks/usePagedBookmarks';
import { BookmarkCopyPicker } from '@/features/categories/BookmarkCopyPicker';
import { CategoryFilter } from '@/features/categories/CategoryFilter';
import { retainSelectedOption, tagOptions } from '@/features/selection/options';
import { VisibilityBadge } from '@/features/visibility/VisibilityField';
import { useApiData } from '@/hooks/useApiData';
import { bookmarkIconSrc, firstGlyph } from '@/lib/iconCache';
import { sameIdOrder, useSortableList } from '@/lib/sortable';
import { cn } from '@/lib/utils';
import { UNCATEGORIZED_SLUG } from '@shared/api/types';
import { domainOf } from '@shared/search';

import { AdminErrorAlert } from './AdminErrorAlert';

type ConfirmRequest = {
  title: string;
  description?: string;
  confirmLabel: string;
  destructive?: boolean;
  action: () => Promise<unknown>;
};

const loadBookmarkForm = () => import('@/features/bookmarks/BookmarkForm');
const BookmarkForm = lazy(() =>
  loadBookmarkForm().then((module) => ({
    default: module.BookmarkForm,
  })),
);

const VIEWS: Array<{ id: BookmarkView; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'active', label: '使用中' },
  { id: 'archive', label: '已归档' },
  { id: 'trash', label: '回收站' },
];

function BookmarkRowIcon({ bookmark }: { bookmark: Bookmark }) {
  const domain = domainOf(bookmark.url);

  return (
    <ImageWithFallback
      src={bookmarkIconSrc(bookmark)}
      width={36}
      height={36}
      className="size-10 shrink-0 rounded-lg border border-border/70 bg-card object-contain p-0.5"
      loading="lazy"
      fallback={
        <span className="grid size-10 shrink-0 place-items-center rounded-lg border border-border/70 bg-muted text-xs font-semibold text-primary">
          {firstGlyph(bookmark.title || domain)}
        </span>
      }
    />
  );
}

/**
 * 后台专用的书签轻量化表格管理：
 * 桌面表格与移动端紧凑行，页码分页（10/20/50/100），分类筛选为可折叠树。
 */
export function WebsitesTab() {
  const auth = useAuthContext();
  const handleUnauthorized = useCallback(() => void auth.logout(), [auth]);
  const reportError = useCallback((message: string) => pushToast(message, 'error'), []);

  const [view, setView] = useState<BookmarkView>('all');
  const [queryDraft, setQueryDraft] = useState('');
  const [query, setQuery] = useState('');
  const [categorySlug, setCategorySlug] = useState<string | undefined>(undefined);
  const [categoryOnly, setCategoryOnly] = useState(false);
  const [tagSlug, setTagSlug] = useState<string | undefined>(undefined);
  const [pageSize, setPageSize] = useState<number>(20);
  const [editor, setEditor] = useState<Bookmark | 'new' | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmRequest | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    const cancelIdle =
      typeof window.requestIdleCallback === 'function'
        ? (() => {
            const id = window.requestIdleCallback(() => {
              void loadBookmarkForm();
            });
            return () => window.cancelIdleCallback(id);
          })()
        : (() => {
            const id = window.setTimeout(() => {
              void loadBookmarkForm();
            }, 300);
            return () => window.clearTimeout(id);
          })();
    return () => {
      aliveRef.current = false;
      cancelIdle();
    };
  }, []);

  // 搜索防抖：250ms 后同步到查询条件。
  useEffect(() => {
    const draft = queryDraft.trim();
    if (draft === query) return;
    const timer = window.setTimeout(() => setQuery(draft), 250);
    return () => window.clearTimeout(timer);
  }, [queryDraft, query]);

  const loadTags = useCallback((signal: AbortSignal) => api.getTags(signal), []);
  const {
    data: tags,
    refresh: refreshTags,
    error: tagsError,
    loading: tagsLoading,
  } = useApiData(loadTags, {
    onUnauthorized: handleUnauthorized,
  });
  const loadCategories = useCallback((signal: AbortSignal) => api.getCategories(signal), []);
  const {
    data: categories,
    refresh: refreshCategories,
    error: categoriesError,
    loading: categoriesLoading,
  } = useApiData(loadCategories, {
    onUnauthorized: handleUnauthorized,
  });

  const selectedCategory = useMemo(
    () => categories?.find((item) => item.slug === categorySlug),
    [categories, categorySlug],
  );
  const selectedHasChildren = Boolean(
    selectedCategory && categories?.some((item) => item.parentId === selectedCategory.id),
  );
  const effectiveCategoryOnly = Boolean(
    categorySlug && categorySlug !== UNCATEGORIZED_SLUG && (!selectedHasChildren || categoryOnly),
  );

  const page = usePagedBookmarks({
    view,
    category: categorySlug,
    categoryOnly: effectiveCategoryOnly,
    tag: tagSlug,
    query,
    pageSize,
    onUnauthorized: handleUnauthorized,
    onError: reportError,
  });

  const canReorder =
    view === 'active' &&
    Boolean(categorySlug) &&
    (categorySlug === UNCATEGORIZED_SLUG || effectiveCategoryOnly) &&
    !query &&
    !tagSlug &&
    page.items.length > 1 &&
    !page.loading;

  const pageRef = useRef(page);
  const scopeSignature = `${view}|${categorySlug ?? ''}|${effectiveCategoryOnly}|${page.page}|${pageSize}`;
  const scopeRef = useRef(scopeSignature);
  const baselineOrderRef = useRef<number[] | null>(null);

  useLayoutEffect(() => {
    pageRef.current = page;
    scopeRef.current = scopeSignature;
  }, [page, scopeSignature]);

  useEffect(() => {
    baselineOrderRef.current = null;
  }, [scopeSignature]);

  const handleOrderChange = useCallback(
    (nextIds: number[], { commit }: { commit: boolean }) => {
      const currentIds = pageRef.current.items.map((item) => item.id);
      if (!baselineOrderRef.current) {
        baselineOrderRef.current = currentIds;
      }
      pageRef.current.setOrder(nextIds);
      if (!commit) {
        if (sameIdOrder(nextIds, baselineOrderRef.current)) {
          baselineOrderRef.current = null;
        }
        return;
      }

      const rollbackIds = baselineOrderRef.current;
      baselineOrderRef.current = null;
      const requestScope = scopeRef.current;
      setSavingOrder(true);
      void api
        .reorderBookmarks(nextIds)
        .then(() => {
          if (!aliveRef.current || scopeRef.current !== requestScope) return;
          pushToast('排序已更新', 'success');
        })
        .catch((error: unknown) => {
          if (error instanceof ApiError && error.status === 401) {
            handleUnauthorized();
            return;
          }
          if (!aliveRef.current || scopeRef.current !== requestScope) return;
          pageRef.current.setOrder(rollbackIds);
          pushToast(error instanceof Error ? error.message : '排序更新失败', 'error');
        })
        .finally(() => {
          if (aliveRef.current) setSavingOrder(false);
        });
    },
    [handleUnauthorized],
  );

  const sortable = useSortableList({
    items: page.items,
    enabled: canReorder && !savingOrder,
    layout: 'vertical',
    getLabel: (item) => item.title,
    onChangeOrder: handleOrderChange,
  });

  const mutations = useBookmarkMutations({
    onContentChange: page.refresh,
    invalidateTags: refreshTags,
    invalidateCategories: refreshCategories,
    onError: reportError,
    onSuccess(change) {
      if (change.kind === 'created' || change.kind === 'updated') setEditor(null);
      const message =
        change.kind === 'copied'
          ? `已复制到「${change.bookmark.categoryName ?? '未分类'}」`
          : {
              created: '书签已创建',
              updated: '书签已更新',
              archived: '已归档',
              restored: '已恢复',
              trashed: '已移入回收站',
              deleted: '已永久删除',
            }[change.kind];
      pushToast(message, 'success');
    },
  });

  const tagsForSelect = useMemo(
    () =>
      retainSelectedOption(
        [{ value: '', label: '全部标签' }, ...tagOptions(tags ?? [], true)],
        tagSlug ?? '',
      ),
    [tags, tagSlug],
  );

  function selectView(next: BookmarkView) {
    setView(next);
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1
          tabIndex={-1}
          className="font-display text-3xl font-semibold tracking-tight outline-none"
        >
          书签管理
        </h1>
        <p className="text-sm leading-6 text-muted-foreground">
          查看和整理全部书签，包括使用中、已归档及回收站中的书签。
        </p>
      </div>

      {categoriesError ? (
        <AdminErrorAlert
          message={`分类加载失败：${categoriesError}`}
          onRetry={refreshCategories}
          retrying={categoriesLoading}
        />
      ) : null}
      {tagsError ? (
        <AdminErrorAlert
          message={`标签加载失败：${tagsError}`}
          onRetry={refreshTags}
          retrying={tagsLoading}
        />
      ) : null}
      {categoriesLoading ? <p className="text-sm text-muted-foreground">分类加载中…</p> : null}
      {tagsLoading ? <p className="text-sm text-muted-foreground">标签加载中…</p> : null}

      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-soft">
        <ToggleGroup
          aria-label="状态筛选"
          value={[view]}
          onValueChange={(values) => {
            const next = VIEWS.find((item) => item.id === values[0]);
            if (next) selectView(next.id);
          }}
          variant="outline"
          size="default"
          spacing={0}
        >
          {VIEWS.map((item) => (
            <ToggleGroupItem key={item.id} value={item.id}>
              {item.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>

        <div className="flex min-h-11 min-w-0 flex-[1_1_12rem] items-center gap-2 rounded-lg border border-border/70 bg-card px-3 py-2 focus-within:border-primary/50">
          <Search aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <input
            type="search"
            enterKeyHint="search"
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
            value={queryDraft}
            onChange={(event) => setQueryDraft(event.target.value)}
            placeholder="搜索标题、网址或描述"
            aria-label="搜索书签"
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {queryDraft ? (
            <button
              type="button"
              aria-label="清除搜索"
              onClick={() => {
                setQueryDraft('');
                setQuery('');
              }}
              className="grid size-5 shrink-0 place-items-center rounded text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>

        <CategoryFilter
          categories={categories ?? []}
          selectedSlug={categorySlug}
          onSelect={(slug) => {
            setCategorySlug(slug);
            setCategoryOnly(false);
          }}
          disabled={categoriesLoading && categories === null}
        />

        {selectedHasChildren && view === 'active' ? (
          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground select-none">
            <Checkbox
              checked={categoryOnly}
              onCheckedChange={(checked) => setCategoryOnly(checked === true)}
            />
            仅直属
          </label>
        ) : null}

        <SearchSelect
          value={tagSlug ?? ''}
          onChange={(value) => setTagSlug(value || undefined)}
          label="按标签筛选"
          placeholder="搜索标签"
          options={tagsForSelect}
          disabled={tagsLoading && tags === null}
          className="max-w-full sm:max-w-52"
        />

        <Button
          size="sm"
          onClick={() => setEditor('new')}
          onPointerEnter={() => void loadBookmarkForm()}
          onFocus={() => void loadBookmarkForm()}
          className="ml-auto"
        >
          <Plus className="size-4" />
          添加书签
        </Button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-xs text-muted-foreground">
        <span>
          {page.loading ? '加载中…' : page.error ? '加载失败' : `共 ${page.total} 条书签`}
        </span>
        {canReorder ? (
          <span>{savingOrder ? '保存排序中…' : '当前按分类顺序排列，可拖拽手柄或上下移调整'}</span>
        ) : view === 'active' &&
          selectedHasChildren &&
          !categoryOnly &&
          !query &&
          !tagSlug &&
          !page.loading ? (
          <span>勾选「仅直属」可调整该分类直属书签顺序</span>
        ) : null}
      </div>

      {page.loading ? (
        <div className="flex flex-col gap-3 rounded-lg border border-border bg-card p-6">
          {Array.from({ length: 5 }).map((_, index) => (
            <Skeleton key={index} className="h-10 rounded-lg" />
          ))}
        </div>
      ) : page.error ? (
        <Alert variant="destructive">
          <AlertDescription>
            {page.error}
            <Button variant="outline" onClick={page.refresh}>
              重试
            </Button>
          </AlertDescription>
        </Alert>
      ) : page.items.length === 0 ? (
        <div className="rounded-lg border border-border bg-card py-16 text-center">
          <Globe className="mx-auto size-8 text-muted-foreground/40" />
          <p className="mt-3 text-sm font-medium">没有符合条件的书签</p>
          <p className="mt-1 text-xs text-muted-foreground">调整筛选条件，或新建一个书签。</p>
        </div>
      ) : (
        <div
          ref={canReorder ? sortable.setMarkerRef : undefined}
          className="relative overflow-hidden rounded-2xl border border-border bg-card shadow-soft"
        >
          {canReorder ? (
            <p role="status" className="sr-only">
              {sortable.announcement}
            </p>
          ) : null}
          {/* table-fixed + w-full：列宽固定、内容截断，避免横向滚动 */}
          <Table
            containerLabel="书签管理列表"
            className="block table-fixed md:table [&_button]:size-11 md:[&_button]:size-8"
          >
            <TableCaption className="sr-only">书签管理列表</TableCaption>
            <TableHeader className="hidden bg-muted/40 md:table-header-group">
              <TableRow className="border-border/60 hover:bg-transparent">
                {canReorder ? (
                  <TableHead scope="col" className="w-10 text-xs font-semibold">
                    <span className="sr-only">排序</span>
                  </TableHead>
                ) : null}
                <TableHead scope="col" className="text-xs font-semibold">
                  书签
                </TableHead>
                <TableHead
                  scope="col"
                  className="hidden w-[12rem] text-xs font-semibold lg:table-cell"
                >
                  分类 / 标签
                </TableHead>
                <TableHead scope="col" className="w-[5rem] text-center text-xs font-semibold">
                  状态
                </TableHead>
                <TableHead
                  scope="col"
                  className={cn(
                    'pr-4 text-right text-xs font-semibold',
                    canReorder ? 'w-[13rem]' : 'w-[9rem]',
                  )}
                >
                  操作
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody
              ref={canReorder ? sortable.setListRef : undefined}
              onFocus={canReorder ? sortable.onListFocus : undefined}
              className="block md:table-row-group"
            >
              {page.items.map((bookmark, index) => {
                const active = !bookmark.deletedAt && !bookmark.archivedAt;
                const rowBusy = mutations.pendingIds.has(bookmark.id);
                const itemProps = canReorder ? sortable.getItemProps(bookmark.id) : undefined;
                const handleProps = canReorder
                  ? sortable.getHandleProps(bookmark, index)
                  : undefined;

                return (
                  <TableRow
                    key={bookmark.id}
                    {...itemProps}
                    className={cn(
                      'group grid grid-cols-[minmax(0,1fr)_auto] items-center border-border/50 px-2 py-2 md:table-row md:p-0',
                      canReorder && 'sortable-item',
                    )}
                  >
                    {canReorder && handleProps ? (
                      <TableCell className="col-span-2 pb-0 md:w-10 md:py-3.5 md:pl-3">
                        <Button
                          {...handleProps}
                          variant="ghost"
                          size="icon-sm"
                          title="拖拽或按空格调整顺序"
                          className="drag-handle"
                        >
                          <GripVertical aria-hidden="true" className="size-4" />
                        </Button>
                      </TableCell>
                    ) : null}
                    {/* 书签：favicon + 标题 + 网址（同一格内截断） */}
                    <TableCell className="min-w-0 py-3.5">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <BookmarkRowIcon bookmark={bookmark} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-semibold text-foreground">
                              {bookmark.title}
                            </span>
                            <VisibilityBadge item={bookmark} />
                          </div>
                          {bookmark.description ? (
                            <p
                              className="mt-0.5 truncate text-xs text-muted-foreground"
                              title={bookmark.description}
                            >
                              {bookmark.description}
                            </p>
                          ) : null}
                          <a
                            href={bookmark.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex max-w-full items-center gap-1 truncate text-xs text-muted-foreground transition hover:text-primary"
                            title={bookmark.url}
                          >
                            <span className="truncate">{domainOf(bookmark.url)}</span>
                            <ExternalLink
                              aria-hidden="true"
                              className="size-2.5 shrink-0 opacity-60"
                            />
                          </a>
                        </div>
                      </div>
                    </TableCell>

                    <TableCell className="hidden py-3.5 lg:table-cell">
                      <p className="truncate text-sm">{bookmark.categoryName ?? '未分类'}</p>
                      <p
                        className="mt-1 truncate text-xs text-muted-foreground"
                        title={bookmark.tags.join('、')}
                      >
                        {bookmark.tags.join('、') || '无标签'}
                      </p>
                    </TableCell>
                    {/* 状态 */}
                    <TableCell className="py-3 text-center">
                      <span className="sr-only md:hidden">状态：</span>
                      {bookmark.deletedAt ? (
                        <Badge variant="destructive">回收站</Badge>
                      ) : bookmark.archivedAt ? (
                        <Badge variant="secondary">已归档</Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className="border-primary/30 bg-primary/10 text-primary"
                        >
                          正常
                        </Badge>
                      )}
                    </TableCell>

                    {/* 操作 */}
                    <TableCell className="col-span-2 border-t border-border/30 py-1.5 pr-2 text-right md:border-0 md:py-3 md:pr-4">
                      <div className="flex items-center justify-end gap-0.5">
                        {canReorder ? (
                          <>
                            <Button
                              ref={sortable.registerMoveButton(bookmark.id, -1)}
                              variant="ghost"
                              size="icon-sm"
                              disabled={index === 0 || savingOrder}
                              onClick={() => sortable.moveBy(bookmark.id, -1)}
                              aria-label={`上移：${bookmark.title}`}
                              title="上移"
                            >
                              <ChevronUp aria-hidden="true" className="size-3.5" />
                            </Button>
                            <Button
                              ref={sortable.registerMoveButton(bookmark.id, 1)}
                              variant="ghost"
                              size="icon-sm"
                              disabled={index === page.items.length - 1 || savingOrder}
                              onClick={() => sortable.moveBy(bookmark.id, 1)}
                              aria-label={`下移：${bookmark.title}`}
                              title="下移"
                            >
                              <ChevronDown aria-hidden="true" className="size-3.5" />
                            </Button>
                          </>
                        ) : null}
                        {active ? (
                          <>
                            <BookmarkCopyPicker
                              bookmark={bookmark}
                              categories={categories ?? []}
                              disabled={rowBusy}
                              onCopy={(categoryId) =>
                                void mutations.copyToCategory(bookmark, categoryId)
                              }
                            />
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              disabled={rowBusy}
                              onClick={() => setEditor(bookmark)}
                              onPointerEnter={() => void loadBookmarkForm()}
                              onFocus={() => void loadBookmarkForm()}
                              aria-label={`编辑：${bookmark.title}`}
                              title="编辑书签"
                            >
                              <Pencil aria-hidden="true" className="size-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              disabled={rowBusy}
                              onClick={() =>
                                setConfirmState({
                                  title: `归档「${bookmark.title}」？`,
                                  description:
                                    '归档后书签会移入「已归档」状态，可随时取消归档恢复。',
                                  confirmLabel: '归档',
                                  destructive: false,
                                  action: () => mutations.changeState(bookmark.id, 'archive'),
                                })
                              }
                              aria-label={`归档：${bookmark.title}`}
                              title="归档"
                            >
                              <Archive aria-hidden="true" className="size-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              disabled={rowBusy}
                              onClick={() =>
                                setConfirmState({
                                  title: `移入回收站「${bookmark.title}」？`,
                                  description: '可以将书签移入回收站，之后仍可从回收站恢复。',
                                  confirmLabel: '移入回收站',
                                  action: () => mutations.changeState(bookmark.id, 'trash'),
                                })
                              }
                              aria-label={`移入回收站：${bookmark.title}`}
                              title="移入回收站"
                              className="text-muted-foreground hover:text-destructive"
                            >
                              <Trash2 aria-hidden="true" className="size-3.5" />
                            </Button>
                          </>
                        ) : bookmark.deletedAt ? (
                          <>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              disabled={rowBusy}
                              onClick={() => void mutations.changeState(bookmark.id, 'restore')}
                              aria-label={`恢复：${bookmark.title}`}
                              title="从回收站恢复"
                            >
                              <Undo2 aria-hidden="true" className="size-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              disabled={rowBusy}
                              onClick={() =>
                                setConfirmState({
                                  title: `永久删除「${bookmark.title}」？`,
                                  description: '此操作不可撤销，记录将从回收站中彻底移除。',
                                  confirmLabel: '永久删除',
                                  action: () => mutations.changeState(bookmark.id, 'delete'),
                                })
                              }
                              aria-label={`永久删除：${bookmark.title}`}
                              title="彻底删除"
                              className="text-destructive hover:text-destructive"
                            >
                              <X aria-hidden="true" className="size-3.5" />
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              disabled={rowBusy}
                              onClick={() => void mutations.changeState(bookmark.id, 'restore')}
                              aria-label={`取消归档：${bookmark.title}`}
                              title="恢复到使用中"
                            >
                              <ArchiveRestore aria-hidden="true" className="size-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              disabled={rowBusy}
                              onClick={() => setEditor(bookmark)}
                              onPointerEnter={() => void loadBookmarkForm()}
                              onFocus={() => void loadBookmarkForm()}
                              aria-label={`编辑：${bookmark.title}`}
                              title="编辑书签"
                            >
                              <Pencil aria-hidden="true" className="size-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>

          {/* 分页：页大小 10/20/50/100 + 上一页/下一页 */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 bg-muted/20 p-3">
            <span className="text-xs text-muted-foreground">
              当前 {page.total ? (page.page - 1) * pageSize + 1 : 0}–
              {Math.min(page.page * pageSize, page.total)} 条（第 {page.page} / {page.totalPages}{' '}
              页）
            </span>
            <div className="flex items-center gap-1.5">
              <select
                value={pageSize}
                onChange={(event) => setPageSize(Number(event.target.value))}
                aria-label="每页条数"
                className="h-8 rounded-lg border border-border/70 bg-card px-2 text-xs outline-none focus-visible:border-primary/50"
              >
                {PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size} 条/页
                  </option>
                ))}
              </select>
              <Pagination className="mx-0 w-auto">
                <PaginationContent>
                  <PaginationItem>
                    <PaginationPrevious
                      href="#"
                      text="上一页"
                      aria-disabled={page.page <= 1 || page.loading}
                      onClick={(event) => {
                        event.preventDefault();
                        if (page.page > 1 && !page.loading) page.setPage(page.page - 1);
                      }}
                    />
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationNext
                      href="#"
                      text="下一页"
                      aria-disabled={page.page >= page.totalPages || page.loading}
                      onClick={(event) => {
                        event.preventDefault();
                        if (page.page < page.totalPages && !page.loading)
                          page.setPage(page.page + 1);
                      }}
                    />
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            </div>
          </div>
        </div>
      )}

      <Suspense
        fallback={
          editor !== null ? (
            <p
              role="status"
              className="glass-surface overlay-enter fixed right-4 bottom-4 z-50 rounded-xl border border-border bg-popover p-4 text-sm shadow-lg"
            >
              正在打开编辑器…
            </p>
          ) : null
        }
      >
        {editor !== null ? (
          <BookmarkForm
            open
            bookmark={editor === 'new' ? undefined : editor}
            availableTags={tags ?? []}
            availableCategories={categories ?? []}
            defaultCategoryId={
              editor === 'new' && categorySlug && categorySlug !== UNCATEGORIZED_SLUG
                ? (categories?.find((item) => item.slug === categorySlug)?.id ?? null)
                : null
            }
            onClose={() => setEditor(null)}
            onSubmit={async (input: BookmarkInput) => {
              await mutations.save(input, editor && editor !== 'new' ? editor.id : undefined);
            }}
          />
        ) : null}
      </Suspense>

      <ConfirmDialog
        open={confirmState !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setConfirmState(null);
        }}
        title={confirmState?.title ?? ''}
        description={confirmState?.description}
        confirmLabel={confirmBusy ? '处理中…' : (confirmState?.confirmLabel ?? '确认')}
        destructive={confirmState?.destructive ?? true}
        busy={confirmBusy}
        onConfirm={() => {
          const action = confirmState?.action;
          if (!action || confirmBusy) return;
          setConfirmBusy(true);
          void Promise.resolve()
            .then(() => action())
            .catch(() => {})
            .finally(() => {
              if (aliveRef.current) {
                setConfirmBusy(false);
                setConfirmState(null);
              }
            });
        }}
      />
    </div>
  );
}
