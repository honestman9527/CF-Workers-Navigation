import type { Bookmark, BookmarkInput, MetadataPreview, Visibility } from '@shared/api/types';

import { useEffect, useRef, useState } from 'react';

import { ApiError, api } from '@/api/client';

export type BookmarkEditorProps = {
  open: boolean;
  bookmark?: Bookmark;
  defaultCategoryId?: number | null;
  onSubmit: (input: BookmarkInput) => Promise<void>;
};

function parseTagsString(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function appendTag(tags: string[], raw: string) {
  const result = [...tags];
  for (const value of raw.split(',')) {
    const next = value.trim().replace(/^#/, '').trim();
    if (next && !result.some((item) => item.toLocaleLowerCase() === next.toLocaleLowerCase())) {
      result.push(next);
    }
  }
  return result;
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 前后台共用的编辑状态与提交规则，不依赖任何呈现组件。 */
export function useBookmarkEditor({
  open,
  bookmark,
  defaultCategoryId = null,
  onSubmit,
}: BookmarkEditorProps) {
  const [form, setForm] = useState({
    visibility: undefined as Visibility | undefined,
    title: '',
    url: '',
    description: '',
    iconUrl: '',
    tags: '',
    categoryId: null as number | null,
  });
  const [tagDraft, setTagDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [faviconFetching, setFaviconFetching] = useState(false);
  const [metadata, setMetadata] = useState<MetadataPreview | null>(null);
  const [iconOpen, setIconOpen] = useState(false);
  const metadataRequest = useRef<AbortController | null>(null);
  const faviconRequest = useRef<AbortController | null>(null);
  const submitting = useRef(false);
  const revision = useRef(0);
  const initialUrlRef = useRef('');
  const initialIconRef = useRef('');
  useEffect(() => {
    submitting.current = false;
    setLoading(false);
    setFetching(false);
    setFaviconFetching(false);
    setMetadata(null);
    return () => {
      revision.current += 1;
      metadataRequest.current?.abort();
      faviconRequest.current?.abort();
    };
  }, [open, bookmark, form.url]);
  useEffect(() => {
    if (!open) return;
    initialUrlRef.current = bookmark?.url ?? '';
    initialIconRef.current = bookmark?.iconUrl ?? '';
    setForm(
      bookmark
        ? {
            visibility: bookmark.visibility,
            title: bookmark.title,
            url: bookmark.url,
            description: bookmark.description ?? '',
            iconUrl: bookmark.iconUrl ?? '',
            tags: bookmark.tags.join(', '),
            categoryId: bookmark.categoryId,
          }
        : {
            visibility: undefined,
            title: '',
            url: '',
            description: '',
            iconUrl: '',
            tags: '',
            categoryId: defaultCategoryId,
          },
    );
    setTagDraft('');
    setError(null);
    setMetadata(null);
    setIconOpen(false);
  }, [open, bookmark, defaultCategoryId]);

  const selectedTags = parseTagsString(form.tags);

  function addTag(raw: string) {
    setForm((current) => ({
      ...current,
      tags: appendTag(parseTagsString(current.tags), raw).join(', '),
    }));
    setTagDraft('');
  }

  function removeTag(target: string) {
    setForm((current) => ({
      ...current,
      tags: parseTagsString(current.tags)
        .filter((item) => item !== target)
        .join(', '),
    }));
  }

  async function fetchFavicon(showError = true): Promise<string> {
    const url = form.url.trim();
    if (!url) return '';
    faviconRequest.current?.abort();
    const current = new AbortController();
    faviconRequest.current = current;
    setFaviconFetching(true);
    if (showError) setError(null);
    try {
      const result = await api.getFavicon(url, current.signal);
      if (current.signal.aborted) return '';
      if (result.iconUrl) {
        setForm((prev) => ({ ...prev, iconUrl: result.iconUrl }));
      } else if (showError) {
        setError('自动获取图标已关闭，可填写图标地址');
      }
      return result.iconUrl;
    } catch (caught) {
      if (showError && !current.signal.aborted) {
        setError(caught instanceof ApiError ? caught.message : '获取图标失败');
      }
      return '';
    } finally {
      if (!current.signal.aborted) setFaviconFetching(false);
    }
  }

  async function submit() {
    if (submitting.current) return;
    const trimmedUrl = form.url.trim();
    const trimmedTitle = form.title.trim();
    const trimmedIcon = form.iconUrl.trim();
    if (!trimmedUrl || !trimmedTitle) {
      setError('请填写标题和网址');
      return;
    }
    if (!isValidHttpUrl(trimmedUrl)) {
      setError('网址格式不正确，仅支持 http:// 或 https://');
      return;
    }
    if (trimmedIcon && !isValidHttpUrl(trimmedIcon)) {
      setError('图标地址格式不正确，仅支持 http:// 或 https://');
      return;
    }
    submitting.current = true;
    const currentRevision = revision.current;
    setLoading(true);
    setError(null);
    try {
      // 新建且未手动填写图标时省略 iconUrl，交由服务端按配置兜底并签名代理；编辑时允许清空为 null。
      const iconUrlPayload = trimmedIcon ? trimmedIcon : bookmark ? null : undefined;
      await onSubmit({
        visibility: form.visibility,
        title: trimmedTitle,
        url: trimmedUrl,
        description: form.description.trim() || null,
        ...(iconUrlPayload !== undefined ? { iconUrl: iconUrlPayload } : {}),
        categoryId: form.categoryId,
        tags: appendTag(parseTagsString(form.tags), tagDraft),
      });
    } catch (caught) {
      if (currentRevision === revision.current)
        setError(caught instanceof Error ? caught.message : '保存失败');
    } finally {
      if (currentRevision === revision.current) {
        submitting.current = false;
        setLoading(false);
      }
    }
  }

  async function fetchMetadata() {
    const trimmedUrl = form.url.trim();
    if (!isValidHttpUrl(trimmedUrl)) {
      setError('网址格式不正确，仅支持 http:// 或 https://');
      return;
    }
    metadataRequest.current?.abort();
    const current = new AbortController();
    metadataRequest.current = current;
    setFetching(true);
    setError(null);
    try {
      const result = await api.getMetadata(trimmedUrl, current.signal);
      if (current.signal.aborted) return;
      setMetadata(result);
      const urlChangedFromInitial =
        Boolean(initialUrlRef.current) && trimmedUrl !== initialUrlRef.current;
      setForm((prev) => ({
        ...prev,
        title: prev.title || result.title,
        description: prev.description || result.description,
        iconUrl:
          !prev.iconUrl || (urlChangedFromInitial && prev.iconUrl === initialIconRef.current)
            ? result.iconUrl
            : prev.iconUrl,
      }));
    } catch (caught) {
      if (!current.signal.aborted)
        setError(caught instanceof ApiError ? caught.message : '抓取信息失败');
    } finally {
      if (!current.signal.aborted) setFetching(false);
    }
  }

  return {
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
  };
}
