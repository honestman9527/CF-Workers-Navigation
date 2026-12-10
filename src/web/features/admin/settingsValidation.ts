import type { Settings } from '@shared/api/types';

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** 校验合法的 HTTP(S) URL（与后端 httpUrlSchema 对齐）。 */
export function isValidHttpUrl(value: string, maxLength = 2048): boolean {
  if (!value || value.length > maxLength || hasControlChar(value)) return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 返回首个需要用户修正的字段，供设置页定位到相应标签。 */
export function validateSettingsDraft(
  draft: Settings,
): { tab: string; field: string; message: string } | null {
  if (draft.backgroundImageUrl && !isValidHttpUrl(draft.backgroundImageUrl)) {
    return {
      tab: 'appearance',
      field: 'background-url',
      message: '请输入有效的 HTTP 或 HTTPS 图片网址（最多 2048 字符）',
    };
  }
  if (
    !draft.faviconProxyUrl.includes('{domain}') ||
    !isValidHttpUrl(draft.faviconProxyUrl.replaceAll('{domain}', 'example.com'))
  ) {
    return {
      tab: 'icons',
      field: 'favicon-url',
      message: '请输入有效的 HTTP 或 HTTPS 图标网址模板，并包含 {domain}',
    };
  }
  if (
    !draft.searchEngines.length ||
    draft.searchEngines.length > 20 ||
    !draft.searchEngines.some((engine) => engine.id === draft.defaultEngineId) ||
    draft.searchEngines.some(
      (engine) =>
        !engine.url.includes('{query}') ||
        !isValidHttpUrl(engine.url.replaceAll('{query}', 'test')) ||
        (engine.iconUrl && !isValidHttpUrl(engine.iconUrl)),
    )
  ) {
    return {
      tab: 'engines',
      field: 'engine-list',
      message: '保留 1–20 个有效 HTTP(S) 搜索引擎，并选择有效的默认引擎',
    };
  }
  return null;
}
