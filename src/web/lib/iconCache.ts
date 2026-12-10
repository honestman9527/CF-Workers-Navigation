import type { Bookmark } from '@shared/api/types';

const MAX_FAILED_ENTRIES = 500;
const FAILURE_TTL_MS = 10 * 60 * 1000;

const failedIcons = new Map<string, number>();

export function isIconFailed(src: string | null | undefined): boolean {
  if (!src) return false;
  const failedAt = failedIcons.get(src);
  if (failedAt === undefined) return false;
  if (Date.now() - failedAt > FAILURE_TTL_MS) {
    failedIcons.delete(src);
    return false;
  }
  return true;
}

export function markIconFailed(src: string): void {
  if (!src) return;
  failedIcons.delete(src);
  failedIcons.set(src, Date.now());
  while (failedIcons.size > MAX_FAILED_ENTRIES) {
    const oldest = failedIcons.keys().next().value;
    if (oldest === undefined) break;
    failedIcons.delete(oldest);
  }
}

export function clearIconFailureCache(): void {
  failedIcons.clear();
}

/** 优先使用服务端签名的同源缓存代理地址；内网或关闭代理显式返回 null 时不回退外链。 */
export function bookmarkIconSrc(
  bookmark: Pick<Bookmark, 'iconUrl' | 'iconProxyUrl'>,
): string | null {
  return bookmark.iconProxyUrl !== undefined ? bookmark.iconProxyUrl : bookmark.iconUrl;
}

/** 安全提取首个完整 Unicode 字符，避免 charAt(0) 截断 Emoji 代理对。 */
export function firstGlyph(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '?';
  const first = Array.from(trimmed)[0];
  return first ? first.toUpperCase() : '?';
}
