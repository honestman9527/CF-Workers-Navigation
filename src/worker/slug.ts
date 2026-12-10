/** 将名称规范化为稳定 slug。保留中日韩等 Unicode 字母与数字字符，至少需含 1 个字母或数字。 */
export function slugify(value: string): string {
  const normalized = value
    .trim()
    .toLocaleLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '');
  return /[\p{L}\p{N}]/u.test(normalized) ? normalized : '';
}
