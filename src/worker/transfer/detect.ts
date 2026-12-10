import type { ExportFormat } from './types';

const HTML_SNIFF_WINDOW = 4096;

function looksLikeBookmarkHtml(content: string): boolean {
  const head = content.slice(0, HTML_SNIFF_WINDOW);
  return /<!doctype\s+netscape/i.test(head) || /<dl[^>]*>/i.test(head) || /<h3[^>]*>/i.test(head);
}

export type DetectedTransfer = { format: 'html' } | { format: 'json'; parsed?: unknown };

/** 识别导入文件格式；当通过 JSON.parse 探测命中时保留解析结果，避免后续重复解析大文件。 */
export function detectTransferFormat(filename: string, content: string): DetectedTransfer {
  const ext = filename.slice(filename.lastIndexOf('.') + 1).toLowerCase();

  if (ext === 'json') {
    return { format: 'json' };
  }

  if (looksLikeBookmarkHtml(content)) {
    return { format: 'html' };
  }

  try {
    return { format: 'json', parsed: JSON.parse(content) };
  } catch {
    // not json
  }

  throw new Error('无法识别文件格式，请使用 HTML（浏览器书签）或 JSON（nav 备份）');
}

export function detectFormat(filename: string, content: string): ExportFormat {
  return detectTransferFormat(filename, content).format;
}
