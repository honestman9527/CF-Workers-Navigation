import type { Tag } from './api/types';

export type TagIdentity = Pick<Tag, 'name' | 'slug'>;

export type DedupeTagOptions = {
  maxLength?: number;
  limit?: number;
};

/** 将标签或分类名称规范化为稳定 slug：保留 Unicode 字母数字，至少需含 1 个字母或数字。 */
export function normalizeTagSlug(value: string): string {
  const normalized = value
    .trim()
    .toLocaleLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '');
  return /[\p{L}\p{N}]/u.test(normalized) ? normalized : '';
}

/** 按跨端统一的规范化标识判定两个标签名称或 slug 是否等价。 */
export function isSameTag(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  if (!left || !right) return false;
  const leftSlug = normalizeTagSlug(left);
  if (!leftSlug) return false;
  return leftSlug === normalizeTagSlug(right);
}

/** 按规范化标识对标签展示名保序去重，保留首次出现的展示名并过滤无效条目。 */
export function dedupeTagNames(names: readonly string[], options: DedupeTagOptions = {}): string[] {
  const { maxLength, limit } = options;
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of names) {
    const trimmed = raw.trim();
    const name = maxLength !== undefined ? trimmed.slice(0, maxLength).trim() : trimmed;
    const slug = normalizeTagSlug(name);
    if (!name || !slug || seen.has(slug)) continue;
    seen.add(slug);
    result.push(name);
    if (limit !== undefined && result.length >= limit) break;
  }
  return result;
}

/** 在已知标签列表中按规范化恒等式查找匹配项。 */
export function findTagMatch<T extends TagIdentity>(
  tags: readonly T[] | null | undefined,
  query: string | null | undefined,
): T | undefined {
  if (!tags || !query) return undefined;
  return tags.find((item) => isSameTag(item.slug, query) || isSameTag(item.name, query));
}

/** 解析用于路由筛选的标准标签 slug：优先命中已知标签，缺失时回退为规范化标识。 */
export function resolveTagFilterSlug(
  input: string,
  knownTags?: readonly TagIdentity[] | null,
): string {
  const matched = findTagMatch(knownTags, input);
  if (matched) return matched.slug;
  return normalizeTagSlug(input) || input.trim();
}
