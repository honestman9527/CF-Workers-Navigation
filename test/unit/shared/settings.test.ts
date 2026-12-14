import type { Settings } from '@shared/api/types';

import { describe, expect, it } from 'vitest';

import { DEFAULT_SEARCH_ENGINES } from '@shared/search';
import { toPublicSettings } from '@shared/settings';

describe('toPublicSettings', () => {
  it('projects only public fields and strips admin-only settings while preserving engine iconProxyUrl', () => {
    const full: Settings = {
      defaultCategoryVisibility: 'private',
      defaultBookmarkVisibility: 'private',
      faviconProxyUrl: 'https://icons.example.com/{domain}.png',
      faviconProxyEnabled: true,
      searchEngines: DEFAULT_SEARCH_ENGINES.map((engine, index) => ({
        ...engine,
        iconProxyUrl: `/api/v1/icons/proxy?scope=public&d=e${index}.example.com&pv=12345678&sig=abc`,
      })),
      defaultEngineId: 'bing',
      backgroundImageUrl: 'https://cdn.example.com/bg.webp',
      backgroundImageEnabled: true,
    };

    const projected = toPublicSettings(full);
    expect(Object.keys(projected).sort()).toEqual([
      'backgroundImageEnabled',
      'backgroundImageUrl',
      'defaultEngineId',
      'searchEngines',
    ]);
    expect(projected).toEqual({
      searchEngines: full.searchEngines,
      defaultEngineId: 'bing',
      backgroundImageUrl: 'https://cdn.example.com/bg.webp',
      backgroundImageEnabled: true,
    });
  });
});
