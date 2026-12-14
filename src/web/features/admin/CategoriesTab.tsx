import type { Category, Visibility } from '@shared/api/types';

import { Check, ChevronRight, Folder, FolderPlus, Plus, X } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';

import { api } from '@/api/client';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { DialogPanel } from '@/components/DialogPanel';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Empty,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
} from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthContext } from '@/features/auth/useAuthContext';
import {
  VisibilityField,
  VisibilityBadge,
  useVisibilityDefaults,
} from '@/features/visibility/VisibilityField';
import { useApiData } from '@/hooks/useApiData';
import { isComposingKey } from '@/lib/keyboard';
import { cn } from '@/lib/utils';
import { COMMON_CATEGORY_SYSTEM_KEY } from '@shared/category-rules';

import { CATEGORY_ICON_KEYS, categoryIcon } from '../categories/icons';
import {
  buildCategoryTree,
  descendantTotals,
  siblingIds,
  subtreeIds,
  type CategoryNode,
} from '../categories/tree';
import { AdminErrorAlert } from './AdminErrorAlert';
import { CategoryActions } from './CategoryActions';
import { useAdminRun } from './shared';

type CreateTarget = { parentId: number | 'root' };

export function CategoriesTab() {
  const auth = useAuthContext();
  const defaults = useVisibilityDefaults();
  const [createVisibility, setCreateVisibility] = useState<Visibility | undefined>();
  const [permissionTarget, setPermissionTarget] = useState<Category | null>(null);
  const [permission, setPermission] = useState<Visibility>('public');
  const [create, setCreate] = useState<CreateTarget | null>(null);
  const [createName, setCreateName] = useState('');
  const [editing, setEditing] = useState<{ id: number; name: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Category | null>(null);
  const [iconPickerId, setIconPickerId] = useState<number | null>(null);
  // 仅显示一级分类；展开状态在当前页面的数据刷新后保留。
  const [expanded, setExpanded] = useState<Set<number>>(new Set());

  const loadCategories = useCallback((signal: AbortSignal) => api.getCategories(signal), []);
  const {
    data: categories,
    loading,
    error: loadError,
    refresh,
  } = useApiData(loadCategories, {
    onUnauthorized: () => void auth.logout(),
  });
  const { busy, error: runError, run, setError } = useAdminRun();

  const tree = useMemo(() => buildCategoryTree(categories ?? []), [categories]);
  const totals = useMemo(() => descendantTotals(categories ?? []), [categories]);

  function startCreate(parentId: number | 'root') {
    setCreate({ parentId });
    setCreateVisibility(undefined);
    setCreateName('');
    if (parentId !== 'root') {
      setExpanded((prev) => new Set(prev).add(parentId));
    }
  }

  function toggleExpanded(id: number) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  async function commitCreate() {
    if (busy || create === null || (!createVisibility && !defaults.data)) return;
    const name = createName.trim();
    if (!name) return;
    const parentId = create.parentId === 'root' ? null : create.parentId;
    await run(
      async () => {
        await api.createCategory({ name, parentId, visibility: createVisibility });
        setCreate(null);
        setCreateName('');
      },
      {
        message: '分类已创建',
        refresh,
      },
    );
  }

  async function commitRename() {
    if (busy || editing === null) return;
    const name = editing.name.trim();
    const current = (categories ?? []).find((item) => item.id === editing.id);
    if (!name || !current) return;
    if (name === current.name) {
      setEditing(null);
      return;
    }
    await run(
      async () => {
        await api.updateCategory(editing.id, { name });
        setEditing(null);
      },
      {
        message: '分类已重命名',
        refresh,
      },
    );
  }

  async function setIcon(category: Category, icon: string) {
    await run(() => api.updateCategory(category.id, { icon }), {
      message: '图标已更新',
      refresh,
    });
  }

  async function move(category: Category, direction: -1 | 1) {
    const ids = siblingIds(categories ?? [], category);
    const index = ids.indexOf(category.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= ids.length) return;
    const next = [...ids];
    [next[index], next[target]] = [next[target], next[index]];
    await run(() => api.reorderCategories(next), { message: '排序已更新', refresh });
  }

  async function moveTo(category: Category, parentId: number | null) {
    if (category.parentId === parentId) return;
    await run(() => api.updateCategory(category.id, { parentId }), {
      message: '分类已移动',
      refresh,
    });
  }

  async function remove(target: Category) {
    if (busy) return;
    await run(
      async () => {
        await api.deleteCategory(target.id);
        setConfirmDelete(null);
      },
      { message: '分类已删除', refresh },
    );
  }

  const confirmDeleteMeta = useMemo(() => {
    if (!confirmDelete) return null;
    const children = (categories ?? []).filter((item) => item.parentId === confirmDelete.id).length;
    const bookmarks = confirmDelete.bookmarkCount;
    return { children, bookmarks };
  }, [categories, confirmDelete]);

  const createRow = (parentId: number | 'root', depth: number) => (
    <div
      key="create"
      className={cn(
        'flex items-center gap-2 rounded-lg border border-dashed border-primary/40 bg-primary/5 p-2 transition-all',
        depth > 0 &&
          'relative ml-6 before:absolute before:top-1/2 before:-left-3.5 before:h-px before:w-3 before:bg-border/80',
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <VisibilityField
          label="新分类权限"
          value={createVisibility ?? defaults.data?.defaultCategoryVisibility}
          onChange={setCreateVisibility}
          inherited={
            parentId !== 'root' &&
            categories?.find((item) => item.id === parentId)?.effectiveVisibility === 'private'
          }
        />
        {defaults.error ? (
          <p role="alert" className="text-sm text-destructive">
            默认权限加载失败，请选择权限或
            <Button variant="link" onClick={defaults.refresh}>
              重试
            </Button>
          </p>
        ) : null}
        <div className="flex items-center gap-2">
          <FolderPlus className="size-4 shrink-0 text-primary" />
          <Input
            autoFocus
            value={createName}
            disabled={busy}
            onChange={(event) => setCreateName(event.target.value)}
            onKeyDown={(event) => {
              if (busy || isComposingKey(event.nativeEvent)) return;
              if (event.key === 'Enter') {
                event.preventDefault();
                void commitCreate();
              } else if (event.key === 'Escape') {
                setCreate(null);
                setCreateName('');
              }
            }}
            placeholder={parentId === 'root' ? '新一级分类名称' : '子分类名称'}
            className="h-8 bg-card text-xs"
            aria-label="分类名称"
          />
          <Button
            variant="default"
            size="xs"
            disabled={busy || !createName.trim() || (!createVisibility && !defaults.data)}
            onClick={() => void commitCreate()}
            aria-label="确认创建"
          >
            <Check className="size-3.5" />
            创建
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => {
              setCreate(null);
              setCreateName('');
            }}
            aria-label="取消"
            disabled={busy}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  );

  const renderNode = (node: CategoryNode, depth: number) => {
    const Icon = categoryIcon(node.icon);
    const isEditing = editing?.id === node.id;
    const totalCount = totals.get(node.id) ?? node.bookmarkCount;
    const isRoot = depth === 0;
    const isExpanded = expanded.has(node.id);
    const showChildren = isExpanded && (node.children.length > 0 || create?.parentId === node.id);

    const actions = (
      <CategoryActions
        category={node}
        categories={categories ?? []}
        excludedIds={new Set(subtreeIds(categories ?? [], node.id))}
        busy={busy}
        onCreate={() => startCreate(node.id)}
        onRename={() => setEditing({ id: node.id, name: node.name })}
        onReorder={(direction) => void move(node, direction)}
        onPermission={() => {
          setError(null);
          setPermissionTarget(node);
          setPermission(node.visibility);
        }}
        onMove={(parentId) => void moveTo(node, parentId)}
        onDelete={() => setConfirmDelete(node)}
      />
    );

    return (
      <div key={node.id} className="group/node relative">
        {/* 节点行 */}
        <div
          className={cn(
            'group flex min-h-16 items-center gap-2 rounded-xl px-2 py-3 transition-colors sm:px-4',
            isRoot ? 'bg-card hover:bg-muted/50' : 'hover:bg-muted/60',
          )}
        >
          {/* 分级折叠箭头（叶节点占位保持对齐） */}
          {node.children.length > 0 ? (
            <button
              type="button"
              aria-label={`${isExpanded ? '收起' : '展开'}分类 ${node.name}`}
              aria-expanded={isExpanded}
              onClick={() => toggleExpanded(node.id)}
              className="grid size-9 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-muted hover:text-foreground"
            >
              <ChevronRight
                aria-hidden="true"
                className={cn(
                  'size-3.5 transition-transform duration-150',
                  isExpanded && 'rotate-90',
                )}
              />
            </button>
          ) : (
            <span className="grid size-9 shrink-0 place-items-center" aria-hidden />
          )}

          {/* 图标选择触发器（Popover 替代违规 menu，点击图标即关闭） */}
          <Popover
            open={iconPickerId === node.id}
            onOpenChange={(nextOpen) => setIconPickerId(nextOpen ? node.id : null)}
          >
            <PopoverTrigger
              render={
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`为 ${node.name} 选择图标`}
                  className={cn(
                    'grid size-9 shrink-0 cursor-pointer place-items-center rounded-lg border transition',
                    isRoot
                      ? 'border-primary/20 bg-primary/10 text-primary'
                      : 'border-border/70 bg-muted text-muted-foreground hover:text-primary',
                  )}
                />
              }
            >
              <Icon aria-hidden="true" className="size-3.5" />
            </PopoverTrigger>
            <PopoverContent align="start" className="w-56 gap-1.5 p-2">
              <PopoverTitle className="px-1 text-xs font-semibold text-muted-foreground">
                选择分类图标
              </PopoverTitle>
              <Separator />
              <div className="grid grid-cols-5 gap-1 pt-0.5">
                {CATEGORY_ICON_KEYS.map((key) => {
                  const OptionIcon = categoryIcon(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-label={key}
                      aria-pressed={key === node.icon}
                      onClick={() => {
                        setIconPickerId(null);
                        void setIcon(node, key);
                      }}
                      className={cn(
                        'grid size-9 cursor-pointer place-items-center rounded-lg text-muted-foreground transition hover:bg-accent hover:text-foreground',
                        key === node.icon && 'bg-primary/10 text-primary',
                      )}
                    >
                      <OptionIcon aria-hidden="true" className="size-4" />
                    </button>
                  );
                })}
              </div>
            </PopoverContent>
          </Popover>

          {/* 分类名称 */}
          {isEditing ? (
            <Input
              autoFocus
              value={editing.name}
              disabled={busy}
              onChange={(event) => setEditing({ id: editing.id, name: event.target.value })}
              onKeyDown={(event) => {
                if (busy || isComposingKey(event.nativeEvent)) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void commitRename();
                } else if (event.key === 'Escape') {
                  setEditing(null);
                }
              }}
              className="h-7 min-w-0 flex-1 text-xs"
              aria-label="重命名分类"
            />
          ) : (
            <div className="flex min-w-0 flex-1 items-baseline gap-2">
              <span
                className={cn(
                  'truncate',
                  isRoot ? 'text-sm font-semibold text-foreground' : 'text-sm text-foreground/90',
                )}
              >
                {node.name}
              </span>
              {node.systemKey === COMMON_CATEGORY_SYSTEM_KEY ? (
                <Badge variant="secondary" className="shrink-0 self-center text-[11px]">
                  内置
                </Badge>
              ) : null}
              <span className="hidden truncate text-xs text-muted-foreground sm:inline">
                /{node.slug}
              </span>
            </div>
          )}

          <VisibilityBadge item={node} />
          {/* 书签统计徽章 */}
          <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-muted/60 px-2 py-1 text-xs text-muted-foreground tabular-nums">
            <span className="font-medium text-foreground">{node.bookmarkCount}</span>
            <span className="text-muted-foreground/50">/</span>
            <span>{totalCount}</span>
          </span>

          {/* 操作按钮组 */}
          {isEditing ? (
            <div className="flex shrink-0 items-center gap-1">
              <Button
                size="xs"
                disabled={busy || !editing.name.trim()}
                onClick={() => void commitRename()}
              >
                <Check />
                保存
              </Button>
              <Button variant="ghost" size="xs" disabled={busy} onClick={() => setEditing(null)}>
                <X />
                取消
              </Button>
            </div>
          ) : (
            actions
          )}
        </div>

        {/* 子分类容器（带树形导轨连线）；新建子分类时展开父分类 */}
        {showChildren ? (
          <div className="relative ml-4 flex flex-col border-l border-border/60 pl-2 sm:ml-7 sm:pl-3">
            {node.children.map((child) => renderNode(child, depth + 1))}
            {create?.parentId === node.id ? createRow(node.id, depth + 1) : null}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1
          tabIndex={-1}
          className="font-display text-3xl font-semibold tracking-tight outline-none"
        >
          分类管理
        </h1>
        <p className="text-sm leading-6 text-muted-foreground">
          分类是书签的树形归属；内置「常用」分类不可删除或降级为子分类。删除普通分类后子分类自动上移一级，内含书签转为未分类（与未分类同网址的书签将自动移入回收站）。书签数统计为「直属
          / 含子类总数」。
        </p>
      </div>

      <div className="flex items-center justify-between gap-3">
        <Button
          size="sm"
          disabled={busy || categories === null}
          onClick={() => startCreate('root')}
        >
          <Plus className="size-4" />
          新建一级分类
        </Button>
      </div>

      {loadError ? (
        <AdminErrorAlert message={loadError} onRetry={refresh} retrying={loading} />
      ) : null}
      {runError ? <AdminErrorAlert message={runError} /> : null}
      {loading && categories === null ? (
        <Skeleton className="h-44" />
      ) : categories !== null ? (
        <div className="flex flex-col gap-3">
          {create?.parentId === 'root' ? createRow('root', 0) : null}
          {tree.length > 0 ? (
            <div className="divide-y divide-border/50 overflow-hidden rounded-2xl border border-border/60 bg-card p-2">
              {tree.map((node) => renderNode(node, 0))}
            </div>
          ) : create === null ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Folder />
                </EmptyMedia>
                <EmptyTitle>还没有分类</EmptyTitle>
                <EmptyDescription>点击上方「新建一级分类」开启整理。</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : null}
        </div>
      ) : null}

      <p className="text-xs leading-5 text-muted-foreground">
        小提示：点击图标可自定义图标；通过右侧「更多」菜单的「移动」可调整父分类，或移动到根目录。移动会重新计算继承权限，移出私有分类可能公开内容。
      </p>

      <DialogPanel
        open={permissionTarget !== null}
        onClose={() => setPermissionTarget(null)}
        dismissible={!busy}
        title="分类访问权限"
      >
        <div className="flex flex-col gap-5">
          <p>{permissionTarget?.name}</p>
          {runError ? <AdminErrorAlert message={runError} /> : null}
          <VisibilityField
            value={permission}
            onChange={setPermission}
            inherited={
              categories?.find((item) => item.id === permissionTarget?.parentId)
                ?.effectiveVisibility === 'private'
            }
          />
          <p className="text-sm text-muted-foreground">
            设为私有后，全部子分类和书签仅登录可见。改为公开不会修改后代自身的私有设置。
          </p>
          <Button
            disabled={busy}
            onClick={() => {
              if (!permissionTarget) return;
              void run(
                async () => {
                  await api.updateCategory(permissionTarget.id, { visibility: permission });
                  setPermissionTarget(null);
                },
                { message: '分类权限已更新', refresh },
              );
            }}
          >
            保存权限
          </Button>
        </div>
      </DialogPanel>
      <ConfirmDialog
        open={confirmDelete !== null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setConfirmDelete(null);
        }}
        title={confirmDelete ? `删除分类「${confirmDelete.name}」？` : ''}
        description={
          confirmDeleteMeta
            ? `将 ${confirmDeleteMeta.children} 个子分类上移一级，${confirmDeleteMeta.bookmarks} 个直属书签转为未分类（若与未分类存在相同网址，冲突书签将自动移入回收站）。此操作会保留原有私有保护，且不可直接撤销。`
            : undefined
        }
        confirmLabel="删除"
        busy={busy}
        onConfirm={() => {
          if (confirmDelete) void remove(confirmDelete);
        }}
      />
    </div>
  );
}
