import type { Bookmark, BookmarkInput, Category, Tag } from '@shared/api/types';

import { ChevronDown, Image, RefreshCw, Sparkles, X } from 'lucide-react';

import { DialogPanel } from '@/components/DialogPanel';
import { ImageWithFallback } from '@/components/ImageWithFallback';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { CategoryPicker } from '@/features/categories/CategoryPicker';
import { VisibilityField, useVisibilityDefaults } from '@/features/visibility/VisibilityField';
import { isComposingKey } from '@/lib/keyboard';
import { isSameTag } from '@shared/tags';

import { useBookmarkEditor } from './useBookmarkEditor';

export function BookmarkForm({
  open,
  bookmark,
  availableTags = [],
  availableCategories = [],
  defaultCategoryId = null,
  onClose,
  onSubmit,
}: {
  open: boolean;
  bookmark?: Bookmark;
  availableTags?: Tag[];
  availableCategories?: Category[];
  defaultCategoryId?: number | null;
  onClose: () => void;
  onSubmit: (input: BookmarkInput) => Promise<void>;
}) {
  const defaults = useVisibilityDefaults();
  const {
    form,
    setForm,
    tagDraft,
    setTagDraft,
    selectedTags,
    addTag,
    removeTag,
    error,
    loading,
    fetching,
    faviconFetching,
    metadata,
    iconOpen,
    setIconOpen,
    fetchFavicon,
    fetchMetadata,
    submit,
  } = useBookmarkEditor({ open, bookmark, defaultCategoryId, onSubmit });

  const shouldAutoFocusUrl =
    !bookmark &&
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: fine)').matches;

  const suggestedTags = availableTags
    .filter(
      (item) =>
        !selectedTags.some(
          (selected) => isSameTag(selected, item.slug) || isSameTag(selected, item.name),
        ) &&
        (!tagDraft.trim() ||
          item.name.toLocaleLowerCase().includes(tagDraft.trim().toLocaleLowerCase()) ||
          item.slug.toLocaleLowerCase().includes(tagDraft.trim().toLocaleLowerCase())),
    )
    .slice(0, 8);

  return (
    <DialogPanel
      open={open}
      onClose={onClose}
      size="md"
      scrollable={false}
      title={bookmark ? '编辑书签' : '添加书签'}
      description="网址会自动查重。回车添加标签，也可以点选已有标签。"
      dismissible={!loading}
    >
      <form
        noValidate
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="scrollbar-safe scroll-shadow-y min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="px-4 py-3.5 sm:px-6 sm:py-5">
            <fieldset disabled={loading} className="grid min-w-0 grid-cols-1 gap-3.5 sm:gap-4">
              <div className="min-w-0">
                <Label htmlFor="bookmark-url">网址</Label>
                <div className="mt-1.5 flex min-w-0 gap-2">
                  <Input
                    id="bookmark-url"
                    name="url"
                    type="url"
                    inputMode="url"
                    required
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    className="min-w-0 flex-1"
                    value={form.url}
                    onChange={(e) => setForm({ ...form, url: e.target.value })}
                    placeholder="https://example.com"
                    autoFocus={shouldAutoFocusUrl}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    aria-label="自动填写"
                    className="h-10 shrink-0 px-3 sm:px-3.5 pointer-coarse:h-11"
                    disabled={fetching || !form.url}
                    onClick={() => void fetchMetadata()}
                  >
                    <Sparkles aria-hidden="true" className="size-4" />
                    <span className="sr-only sm:not-sr-only">
                      {fetching ? '获取中…' : '自动填写'}
                    </span>
                  </Button>
                </div>
              </div>
              {metadata ? (
                <div className="flex min-w-0 items-center gap-3 rounded-lg border border-primary/20 bg-primary/5 p-3 text-sm">
                  <ImageWithFallback
                    src={
                      metadata.iconProxyUrl !== undefined ? metadata.iconProxyUrl : metadata.iconUrl
                    }
                    width={24}
                    height={24}
                    className="size-6 shrink-0 rounded object-contain"
                    fallback={
                      <Image aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
                    }
                  />
                  <div className="min-w-0">
                    <p className="truncate">{metadata.title}</p>
                    {metadata.partial ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        部分信息未获取到，可手动补充
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}
              <div className="min-w-0">
                <Label htmlFor="bookmark-title">标题</Label>
                <Input
                  id="bookmark-title"
                  name="title"
                  required
                  className="mt-1.5"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="给它一个容易找到的名字"
                />
              </div>
              <div className="min-w-0">
                <Label htmlFor="bookmark-category">分类</Label>
                <div>
                  <CategoryPicker
                    id="bookmark-category"
                    disabled={loading}
                    categories={availableCategories}
                    value={form.categoryId}
                    onChange={(categoryId) => setForm((current) => ({ ...current, categoryId }))}
                  />
                </div>
              </div>
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="bookmark-tags">标签</Label>
                  <span className="text-xs text-muted-foreground">回车确认</span>
                </div>
                <div className="mt-1.5 rounded-md border border-input bg-transparent px-2 py-1.5 focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50">
                  {selectedTags.length > 0 ? (
                    <div className="mb-2 flex flex-wrap gap-1.5">
                      {selectedTags.map((item) => (
                        <span
                          key={item}
                          className="inline-flex items-center gap-1 rounded-md bg-primary/10 px-2 py-1 text-xs font-medium text-primary"
                        >
                          #{item}
                          <button
                            type="button"
                            className="rounded-sm text-primary/70 hover:text-primary"
                            onClick={() => removeTag(item)}
                            aria-label={`移除标签 ${item}`}
                          >
                            <X className="size-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : null}
                  <Input
                    id="bookmark-tags"
                    value={tagDraft}
                    onChange={(event) => setTagDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (isComposingKey(event.nativeEvent)) return;
                      if (event.key === 'Enter' || event.key === ',') {
                        event.preventDefault();
                        addTag(tagDraft);
                      } else if (
                        event.key === 'Backspace' &&
                        !tagDraft &&
                        selectedTags.length > 0
                      ) {
                        removeTag(selectedTags[selectedTags.length - 1]);
                      }
                    }}
                    placeholder={
                      selectedTags.length > 0 ? '继续添加标签' : '例如：开发、阅读、工具'
                    }
                    className="h-8 border-0 px-1 shadow-none focus-visible:ring-0"
                  />
                </div>
                {suggestedTags.length > 0 ? (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-xs text-muted-foreground">已有标签</span>
                    {suggestedTags.map((item) => (
                      <button
                        key={item.slug}
                        type="button"
                        className="rounded-md border border-border px-2 py-1 text-xs text-muted-foreground transition hover:border-primary/45 hover:bg-primary/5 hover:text-primary"
                        onClick={() => addTag(item.name)}
                      >
                        + {item.name}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <div className="min-w-0">
                <Label htmlFor="bookmark-description">描述</Label>
                <Textarea
                  id="bookmark-description"
                  className="mt-1.5 min-h-16 sm:min-h-20"
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="一句话说明它为什么值得保留"
                />
              </div>
              <VisibilityField
                value={form.visibility ?? defaults.data?.defaultBookmarkVisibility}
                onChange={(visibility) => setForm((current) => ({ ...current, visibility }))}
                inherited={
                  availableCategories.find((item) => item.id === form.categoryId)
                    ?.effectiveVisibility === 'private'
                }
              />
              {defaults.error && !bookmark ? (
                <p role="alert" className="text-sm text-destructive">
                  默认权限加载失败，请明确选择公开或私有。
                  <Button type="button" variant="link" onClick={defaults.refresh}>
                    重试
                  </Button>
                </p>
              ) : null}
              {bookmark?.effectiveVisibility === 'private' &&
              bookmark.visibility === 'public' &&
              bookmark.categoryId !== form.categoryId ? (
                <p className="text-sm text-muted-foreground">
                  移动会重新计算权限；移出私有分类后，此书签可能公开。
                </p>
              ) : null}
              <Collapsible open={iconOpen} onOpenChange={setIconOpen}>
                <CollapsibleTrigger
                  render={
                    <Button type="button" variant="outline" className="w-full justify-between" />
                  }
                >
                  自定义图标
                  <ChevronDown className={iconOpen ? 'rotate-180' : ''} />
                </CollapsibleTrigger>
                <CollapsibleContent className="pt-3">
                  <Label htmlFor="bookmark-icon">图标地址（可选）</Label>
                  <div className="mt-2 flex min-w-0 gap-2">
                    <Input
                      id="bookmark-icon"
                      name="iconUrl"
                      type="url"
                      inputMode="url"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      className="min-w-0 flex-1"
                      value={form.iconUrl}
                      onChange={(e) => setForm({ ...form, iconUrl: e.target.value })}
                      placeholder="https://example.com/favicon.ico"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      aria-label="获取图标"
                      className="shrink-0"
                      disabled={faviconFetching || !form.url.trim()}
                      onClick={() => void fetchFavicon()}
                    >
                      <RefreshCw
                        aria-hidden="true"
                        className={faviconFetching ? 'motion-safe:animate-spin' : ''}
                      />
                      {faviconFetching ? '获取中' : '获取图标'}
                    </Button>
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </fieldset>
          </div>
        </div>
        <div className="shrink-0 border-t border-border/60 bg-popover/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:px-6 sm:py-3.5">
          {error ? (
            <p role="alert" className="mb-2.5 text-xs text-destructive sm:text-sm">
              {error}
            </p>
          ) : null}
          <div className="flex gap-2 sm:justify-end">
            <Button
              type="button"
              variant="ghost"
              disabled={loading}
              onClick={onClose}
              className="flex-1 sm:flex-none"
            >
              取消
            </Button>
            <Button
              type="submit"
              disabled={loading || (!bookmark && !form.visibility && !defaults.data)}
              className="flex-1 sm:flex-none"
            >
              {loading ? '保存中…' : '保存书签'}
            </Button>
          </div>
        </div>
      </form>
    </DialogPanel>
  );
}
