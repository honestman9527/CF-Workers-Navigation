import type { Category, Tag } from '@shared/api/types';

import { ChevronDown, RefreshCw, Sparkles, X } from 'lucide-react';
import { useMemo } from 'react';

import { isComposingKey } from '@/lib/keyboard';
import {
  useBookmarkEditor,
  type BookmarkEditorProps,
} from '@nav/features/bookmarks/useBookmarkEditor';
import { categoryOptions } from '@nav/features/selection/options';
import { useVisibilityDefaults } from '@nav/features/visibility/useVisibilityDefaults';

import { FrontButton, FrontInput, frontInputClass } from './controls';
import { FrontCategorySelect } from './FrontCategorySelect';
import { FrontDialog } from './FrontDialog';

export function FrontBookmarkEditor({
  onClose,
  categories,
  tags,
  ...props
}: BookmarkEditorProps & { onClose: () => void; categories: Category[]; tags: Tag[] }) {
  const editor = useBookmarkEditor(props);
  const defaults = useVisibilityDefaults();
  const { form, setForm } = editor;
  const category = categories.find((item) => item.id === form.categoryId);
  const options = useMemo(
    () => [{ value: '', label: '未分类' }, ...categoryOptions(categories)],
    [categories],
  );
  const suggestedTags = tags
    .filter(
      (tag) =>
        !editor.selectedTags.some(
          (value) => value.toLocaleLowerCase() === tag.name.toLocaleLowerCase(),
        ) && tag.name.toLocaleLowerCase().includes(editor.tagDraft.trim().toLocaleLowerCase()),
    )
    .slice(0, 8);
  const shouldAutoFocusUrl =
    !props.bookmark &&
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: fine)').matches;

  return (
    <FrontDialog
      open={props.open}
      onClose={onClose}
      title={props.bookmark ? '编辑书签' : '添加书签'}
      dismissible={!editor.loading}
      scrollable={false}
      maxWidthClass="sm:max-w-lg"
    >
      <form
        noValidate
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          void editor.submit();
        }}
      >
        <div className="scrollbar-safe scroll-shadow-y min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="px-4 py-3.5 sm:px-6 sm:py-5">
            <fieldset
              disabled={editor.loading}
              className="grid min-w-0 grid-cols-1 gap-3.5 disabled:opacity-60 sm:gap-4"
            >
              <div className="min-w-0">
                <label
                  htmlFor="bookmark-url"
                  className="mb-1.5 block text-xs font-semibold sm:text-sm"
                >
                  网址
                </label>
                <div className="flex min-w-0 gap-2">
                  <FrontInput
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
                    placeholder="https://workers.cloudflare.com"
                    autoFocus={shouldAutoFocusUrl}
                  />
                  <FrontButton
                    tone="subtle"
                    aria-label="自动填写"
                    disabled={editor.fetching || !form.url.trim()}
                    onClick={() => void editor.fetchMetadata()}
                    className="size-11 shrink-0 px-0 sm:w-auto sm:px-3.5"
                  >
                    <Sparkles aria-hidden="true" className="size-4 text-primary" />
                    <span className="sr-only sm:not-sr-only">
                      {editor.fetching ? '获取中…' : '自动填写'}
                    </span>
                  </FrontButton>
                </div>
                {editor.metadata?.partial ? (
                  <p className="mt-1.5 text-xs text-muted-foreground sm:text-sm">
                    部分信息未获取到，可手动补充
                  </p>
                ) : null}
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="bookmark-title"
                  className="mb-1.5 block text-xs font-semibold sm:text-sm"
                >
                  标题
                </label>
                <FrontInput
                  id="bookmark-title"
                  name="title"
                  required
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  placeholder="给它一个容易找到的名字"
                />
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="bookmark-category"
                  className="mb-1.5 block text-xs font-semibold sm:text-sm"
                >
                  分类
                </label>
                <FrontCategorySelect
                  id="bookmark-category"
                  options={options}
                  disabled={editor.loading}
                  label="选择分类"
                  placeholder="搜索分类或上级名称"
                  className="w-full"
                  value={category?.slug ?? ''}
                  onChange={(slug) =>
                    setForm({
                      ...form,
                      categoryId: categories.find((item) => item.slug === slug)?.id ?? null,
                    })
                  }
                />
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="bookmark-tags"
                  className="mb-1.5 block text-xs font-semibold sm:text-sm"
                >
                  标签
                </label>
                {editor.selectedTags.length > 0 ? (
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {editor.selectedTags.map((tag) => (
                      <button
                        type="button"
                        key={tag}
                        onClick={() => editor.removeTag(tag)}
                        aria-label={`移除标签 ${tag}`}
                        className="flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border border-primary/25 bg-accent px-3 text-xs font-medium text-primary transition-colors hover:bg-primary/15 sm:text-sm"
                      >
                        {tag}
                        <X aria-hidden="true" className="size-3.5" />
                      </button>
                    ))}
                  </div>
                ) : null}
                <FrontInput
                  id="bookmark-tags"
                  value={editor.tagDraft}
                  onChange={(e) => editor.setTagDraft(e.target.value)}
                  placeholder="回车添加标签"
                  onKeyDown={(event) => {
                    if (isComposingKey(event.nativeEvent)) return;
                    if (event.key === 'Enter' || event.key === ',') {
                      event.preventDefault();
                      editor.addTag(editor.tagDraft);
                    }
                  }}
                />
                {suggestedTags.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {suggestedTags.map((tag) => (
                      <FrontButton
                        key={tag.id}
                        tone="subtle"
                        className="min-h-8 rounded-lg px-2.5 text-xs pointer-coarse:min-h-10"
                        onClick={() => editor.addTag(tag.name)}
                      >
                        + {tag.name}
                      </FrontButton>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="min-w-0">
                <label
                  htmlFor="bookmark-description"
                  className="mb-1.5 block text-xs font-semibold sm:text-sm"
                >
                  描述
                </label>
                <textarea
                  id="bookmark-description"
                  className={`${frontInputClass} min-h-16 resize-y sm:min-h-20`}
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder="一句话说明它的用途"
                />
              </div>

              <fieldset className="min-w-0">
                <legend className="mb-1.5 text-xs font-semibold sm:text-sm">访问权限</legend>
                <div className="flex gap-2.5 sm:gap-3">
                  {(['public', 'private'] as const).map((value) => {
                    const checked =
                      (form.visibility ?? defaults.data?.defaultBookmarkVisibility) === value;
                    return (
                      <label
                        key={value}
                        className={`flex min-h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3.5 text-sm transition-colors sm:min-h-11 sm:flex-none sm:justify-start pointer-coarse:min-h-11 ${
                          checked
                            ? 'border-primary/45 bg-accent font-medium text-foreground'
                            : 'border-border bg-background/60 text-muted-foreground hover:text-foreground'
                        }`}
                      >
                        <input
                          type="radio"
                          name="visibility"
                          className="size-4 accent-primary"
                          value={value}
                          checked={checked}
                          onChange={() => setForm({ ...form, visibility: value })}
                        />
                        {value === 'public' ? '公开' : '私有'}
                      </label>
                    );
                  })}
                </div>
                <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
                  {category?.effectiveVisibility === 'private'
                    ? '受上级分类限制：当前仅登录可见。移出私有分类后，将按自身权限生效。'
                    : '公开内容无需登录；私有内容仅管理员登录后可见。'}
                </p>
              </fieldset>

              {props.bookmark?.effectiveVisibility === 'private' &&
              props.bookmark.visibility === 'public' &&
              props.bookmark.categoryId !== form.categoryId ? (
                <p className="rounded-xl border border-border bg-secondary/60 px-3.5 py-2.5 text-xs text-muted-foreground sm:text-sm">
                  移动会重新计算权限；移出私有分类后，此书签可能公开。
                </p>
              ) : null}

              {defaults.error && !props.bookmark ? (
                <p role="alert" className="text-xs text-destructive sm:text-sm">
                  默认权限加载失败，请明确选择公开或私有。
                  <FrontButton onClick={defaults.refresh}>重试</FrontButton>
                </p>
              ) : null}

              <div className="min-w-0">
                <FrontButton
                  tone="subtle"
                  className="w-full justify-between rounded-xl"
                  aria-expanded={editor.iconOpen}
                  onClick={() => editor.setIconOpen(!editor.iconOpen)}
                >
                  自定义图标
                  <ChevronDown
                    aria-hidden="true"
                    className={`size-4 transition-transform ${editor.iconOpen ? 'rotate-180' : ''}`}
                  />
                </FrontButton>
                {editor.iconOpen ? (
                  <div className="mt-2.5 rounded-xl border border-border bg-secondary/40 p-3">
                    <label
                      htmlFor="bookmark-icon"
                      className="mb-1.5 block text-xs font-medium sm:text-sm"
                    >
                      图标地址（可选）
                    </label>
                    <div className="flex min-w-0 gap-2">
                      <FrontInput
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
                      />
                      <FrontButton
                        tone="subtle"
                        aria-label="获取图标"
                        disabled={editor.faviconFetching || !form.url.trim()}
                        onClick={() => void editor.fetchFavicon()}
                        className="size-11 shrink-0 px-0"
                      >
                        <RefreshCw
                          aria-hidden="true"
                          className={`size-4 ${editor.faviconFetching ? 'motion-safe:animate-spin' : ''}`}
                        />
                      </FrontButton>
                    </div>
                  </div>
                ) : null}
              </div>
            </fieldset>
          </div>
        </div>
        <div className="shrink-0 border-t border-border/60 bg-popover/95 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:px-6 sm:py-3.5">
          {editor.error ? (
            <p role="alert" className="mb-2.5 text-xs text-destructive sm:text-sm">
              {editor.error}
            </p>
          ) : null}
          <div className="flex gap-2 sm:justify-end">
            <FrontButton
              tone="subtle"
              disabled={editor.loading}
              onClick={onClose}
              className="flex-1 sm:flex-none"
            >
              取消
            </FrontButton>
            <FrontButton
              type="submit"
              tone="primary"
              disabled={editor.loading || (!props.bookmark && !form.visibility && !defaults.data)}
              className="flex-1 sm:flex-none"
            >
              {editor.loading ? '保存中…' : '保存书签'}
            </FrontButton>
          </div>
        </div>
      </form>
    </FrontDialog>
  );
}
