import type { Settings } from '@shared/api/types';

import { describe, expect, it } from 'vitest';

import { isValidHttpUrl, validateSettingsDraft } from '@/features/admin/settingsValidation';

function makeValidDraft(overrides: Partial<Settings> = {}): Settings {
  return {
    defaultCategoryVisibility: 'public',
    defaultBookmarkVisibility: 'public',
    faviconProxyUrl: 'https://icon.horse/icon/{domain}',
    faviconProxyEnabled: true,
    backgroundImageUrl: '',
    backgroundImageEnabled: false,
    defaultEngineId: 'google',
    searchEngines: [
      { id: 'google', name: 'Google', url: 'https://google.com/search?q={query}', builtin: true },
    ],
    ...overrides,
  };
}

describe('isValidHttpUrl', () => {
  it('仅接受无控制字符且在长度限制内的 HTTP/HTTPS 网址', () => {
    expect(isValidHttpUrl('https://example.com/path?a=1')).toBe(true);
    expect(isValidHttpUrl('http://example.com')).toBe(true);
    expect(isValidHttpUrl('')).toBe(false);
    expect(isValidHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isValidHttpUrl('data:image/png;base64,abc')).toBe(false);
    expect(isValidHttpUrl('https://example.com/\nnewline')).toBe(false);
    expect(isValidHttpUrl('https://example.com/\x7fdel')).toBe(false);
    expect(isValidHttpUrl(`https://example.com/${'a'.repeat(2040)}`)).toBe(false);
  });
});

describe('validateSettingsDraft', () => {
  it('有效设置返回 null', () => {
    expect(validateSettingsDraft(makeValidDraft())).toBeNull();
  });

  it('校验背景图片网址并定位到 appearance 标签', () => {
    expect(
      validateSettingsDraft(makeValidDraft({ backgroundImageUrl: 'javascript:alert(1)' })),
    ).toMatchObject({ tab: 'appearance', field: 'background-url' });
  });

  it('校验图标模板包含 {domain} 且替换后为有效 HTTP(S) 网址', () => {
    expect(
      validateSettingsDraft(makeValidDraft({ faviconProxyUrl: 'https://icon.horse/fixed.png' })),
    ).toMatchObject({ tab: 'icons', field: 'favicon-url' });
    expect(
      validateSettingsDraft(makeValidDraft({ faviconProxyUrl: 'ftp://icon.horse/{domain}' })),
    ).toMatchObject({ tab: 'icons', field: 'favicon-url' });
  });

  it('校验搜索引擎数量 1–20、默认引擎存在、{query} 占位符及可选图标网址', () => {
    expect(validateSettingsDraft(makeValidDraft({ searchEngines: [] }))).toMatchObject({
      tab: 'engines',
      field: 'engine-list',
    });

    const tooMany = Array.from({ length: 21 }, (_, idx) => ({
      id: `e-${idx}`,
      name: `Engine ${idx}`,
      url: 'https://search.example.com/?q={query}',
      builtin: false,
    }));
    expect(
      validateSettingsDraft(makeValidDraft({ searchEngines: tooMany, defaultEngineId: 'e-0' })),
    ).toMatchObject({ tab: 'engines', field: 'engine-list' });

    expect(validateSettingsDraft(makeValidDraft({ defaultEngineId: 'missing' }))).toMatchObject({
      tab: 'engines',
      field: 'engine-list',
    });

    expect(
      validateSettingsDraft(
        makeValidDraft({
          searchEngines: [
            { id: 'google', name: 'Google', url: 'https://google.com/search', builtin: true },
          ],
        }),
      ),
    ).toMatchObject({ tab: 'engines', field: 'engine-list' });

    expect(
      validateSettingsDraft(
        makeValidDraft({
          searchEngines: [
            {
              id: 'google',
              name: 'Google',
              url: 'https://google.com/search?q={query}',
              iconUrl: 'javascript:evil()',
              builtin: true,
            },
          ],
        }),
      ),
    ).toMatchObject({ tab: 'engines', field: 'engine-list' });
  });
});
