import type { TransferBookmark, TransferCategory, TransferData } from './types';

import { UNCATEGORIZED_SLUG } from '../../shared/api/types';
import { slugify } from '../slug';
import { isHttpUrl } from '../validation';
import { normalizeSqliteTimestamp, parseUtcTimestamp } from './time';

const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

const MAX_TITLE_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 2000;
const MAX_CATEGORY_NAME_LENGTH = 40;
const MAX_URL_LENGTH = 2048;

const ATTR_PATTERNS = {
  HREF: /\bHREF\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
  ICON: /\bICON\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
  ICON_URI: /\bICON_URI\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
  ADD_DATE: /\bADD_DATE\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
} as const;

/** 未分类书签在 HTML 导出/导入中使用的文件夹名称。 */
const UNCATEGORIZED_NAME = '未分类';

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ENTITIES[char] ?? char);
}

function escapeHtmlDescription(value: string): string {
  return escapeHtml(value).replace(/\r\n|\r|\n/g, '&#10;');
}

function unescapeHtml(value: string): string {
  return value
    .replace(/&#(?:10|x0*a);/gi, '\n')
    .replace(/&#(?:13|x0*d);/gi, '\r')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractAttr(tag: string, name: keyof typeof ATTR_PATTERNS): string | null {
  const match = tag.match(ATTR_PATTERNS[name]);
  const raw = match?.[1] ?? match?.[2];
  return raw !== undefined ? unescapeHtml(raw) : null;
}

function parseIcon(icon: string | null, iconUri: string | null): string | null {
  for (const candidate of [iconUri, icon]) {
    const value = candidate?.trim();
    if (value && value.length <= MAX_URL_LENGTH && isHttpUrl(value)) return value;
  }
  return null;
}

function parseAddedAt(addDate: string | null): string | null {
  if (!addDate) return null;
  const timestamp = Number(addDate);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  const date = new Date(timestamp * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return normalizeSqliteTimestamp(date.toISOString());
}

type FolderEntry = { name: string; slug: string };

/** 向上找最近的「非未分类」文件夹作为分类；没有则返回 null（书签属于未分类）。 */
function nearestCategorySlug(stack: FolderEntry[]): string | null {
  for (let index = stack.length - 1; index >= 0; index -= 1) {
    if (stack[index].slug !== UNCATEGORIZED_SLUG) return stack[index].slug;
  }
  return null;
}

export function parseHtml(input: string): TransferData {
  const lines = input.split(/\r?\n/);
  const folderStack: FolderEntry[] = [];
  const bookmarks: TransferBookmark[] = [];
  const categories: TransferCategory[] = [];
  const seenSlugs = new Set<string>();
  let lastBookmark: TransferBookmark | null = null;
  let readingDescription = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (readingDescription && lastBookmark && lastBookmark.description !== undefined) {
        lastBookmark.description = `${lastBookmark.description}\n`.slice(0, MAX_DESCRIPTION_LENGTH);
      }
      continue;
    }
    if (/^<DL(?:\s|>)/i.test(line)) {
      readingDescription = false;
      continue;
    }
    if (/^<\/DL>/i.test(line)) {
      readingDescription = false;
      folderStack.pop();
      continue;
    }

    const folderMatch = line.match(/^<DT>\s*<H3[^>]*>([^<]*)<\/H3>/i);
    if (folderMatch) {
      readingDescription = false;
      const name =
        unescapeHtml(folderMatch[1]).trim().slice(0, MAX_CATEGORY_NAME_LENGTH).trim() ||
        '未命名分类';
      const baseSlug = (slugify(name) || 'folder').slice(0, 64);
      const uncategorized = baseSlug === UNCATEGORIZED_SLUG || name === UNCATEGORIZED_NAME;
      let slug = baseSlug;
      for (let suffix = 2; seenSlugs.has(slug); suffix += 1) {
        const ending = `-${suffix}`;
        slug = `${baseSlug.slice(0, 64 - ending.length)}${ending}`;
      }
      const parentSlug = nearestCategorySlug(folderStack);
      folderStack.push({ name, slug: uncategorized ? UNCATEGORIZED_SLUG : slug });
      if (!uncategorized) {
        seenSlugs.add(slug);
        categories.push({ name, slug, parentSlug });
      }
      lastBookmark = null;
      continue;
    }

    const bookmarkMatch = line.match(/^<DT>\s*<A\s+([^>]*)>([^<]*)<\/A>/i);
    if (bookmarkMatch) {
      readingDescription = false;
      const attrs = bookmarkMatch[1];
      const url = extractAttr(attrs, 'HREF')?.trim();
      if (!url || url.length > MAX_URL_LENGTH || !isHttpUrl(url)) {
        lastBookmark = null;
        continue;
      }
      const bookmark: TransferBookmark = {
        title:
          unescapeHtml(bookmarkMatch[2]).trim().slice(0, MAX_TITLE_LENGTH).trim() || '未命名书签',
        url,
        iconUrl: parseIcon(extractAttr(attrs, 'ICON'), extractAttr(attrs, 'ICON_URI')),
        addedAt: parseAddedAt(extractAttr(attrs, 'ADD_DATE')),
        categorySlug: nearestCategorySlug(folderStack),
      };
      bookmarks.push(bookmark);
      lastBookmark = bookmark;
      continue;
    }

    const descriptionMatch = line.match(/^<DD>(.*)$/i);
    if (descriptionMatch && lastBookmark) {
      lastBookmark.description = unescapeHtml(descriptionMatch[1])
        .trim()
        .slice(0, MAX_DESCRIPTION_LENGTH);
      readingDescription = true;
      continue;
    }

    if (
      readingDescription &&
      lastBookmark &&
      !/^<(?:!|meta\b|title\b|h1\b|dt\b|dl\b|\/dl\b|p\b)/i.test(line)
    ) {
      const next = `${lastBookmark.description ?? ''}\n${unescapeHtml(line)}`.trim();
      lastBookmark.description = next.slice(0, MAX_DESCRIPTION_LENGTH);
    } else {
      readingDescription = false;
    }
  }

  for (const bookmark of bookmarks) {
    if (bookmark.description !== undefined && bookmark.description !== null) {
      bookmark.description = bookmark.description.trim();
    }
  }

  if (bookmarks.length === 0) throw new Error('未找到任何有效书签');
  return {
    version: 1,
    sourceFormat: 'html',
    exportedAt: new Date().toISOString(),
    categories: categories.length > 0 ? categories : undefined,
    bookmarks,
  };
}

export function serializeHtmlBookmark(bookmark: TransferBookmark, indent: string): string {
  const attrs: string[] = [`HREF="${escapeHtml(bookmark.url)}"`];
  if (bookmark.iconUrl) attrs.push(`ICON="${escapeHtml(bookmark.iconUrl)}"`);
  if (bookmark.addedAt) {
    const ms = parseUtcTimestamp(bookmark.addedAt);
    if (ms !== null) attrs.push(`ADD_DATE="${Math.floor(ms / 1000)}"`);
  }
  const lines = [`${indent}<DT><A ${attrs.join(' ')}>${escapeHtml(bookmark.title)}</A>`];
  if (bookmark.description)
    lines.push(`${indent}<DD>${escapeHtmlDescription(bookmark.description)}`);
  return lines.join('\n');
}

export function serializeHtmlFolderStart(name: string, indent: string): string {
  return `${indent}<DT><H3>${escapeHtml(name)}</H3>\n${indent}<DL><p>`;
}

export function serializeHtmlFolderEnd(indent: string): string {
  return `${indent}</DL><p>`;
}

export const HTML_EXPORT_HEADER = [
  '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
  '<!-- This is an automatically generated file.',
  '     It will be read and overwritten.',
  '     DO NOT EDIT. -->',
  '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
  '<TITLE>Bookmarks</TITLE>',
  '<H1>Bookmarks</H1>',
  '<DL><p>',
].join('\n');
