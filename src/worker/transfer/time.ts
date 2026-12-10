const TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** 将 SQLite UTC 空格串、纯日期串或带时区 ISO 串统一解析为 UTC 毫秒时间戳。 */
export function parseUtcTimestamp(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed || !TIMESTAMP_PATTERN.test(trimmed)) return null;
  let iso: string;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    iso = `${trimmed}T00:00:00Z`;
  } else if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) {
    iso = trimmed.replace(' ', 'T');
  } else {
    iso = `${trimmed.replace(' ', 'T')}Z`;
  }
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

/** 规范化为与 SQLite CURRENT_TIMESTAMP 一致的 UTC 文本格式（YYYY-MM-DD HH:MM:SS），保证文本序与时间序一致。 */
export function normalizeSqliteTimestamp(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const ms = parseUtcTimestamp(value);
  if (ms === null) return null;
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}
