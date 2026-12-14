import type { DrizzleD1Database } from 'drizzle-orm/d1';

import type { PublicSettings, Settings, Visibility } from '../shared/api/types';
import type { SearchEngine } from '../shared/search';

import type { IconProxySigner } from './icon-proxy';
import type { FaviconOpts } from './metadata/types';

import { eq, inArray, sql } from 'drizzle-orm';

import { DEFAULT_SEARCH_ENGINES } from '../shared/search';
import { toPublicSettings } from '../shared/settings';
import { attachEngineIconProxies } from './icon-proxy';
import { settings } from './schema';
import { ServiceError } from './services/errors';

const DEFAULTS = {
  default_category_visibility: 'public',
  default_bookmark_visibility: 'public',
  favicon_proxy_url: 'https://www.google.com/s2/favicons?domain={domain}&sz=64',
  favicon_proxy_enabled: 'true',
  search_engines: JSON.stringify(DEFAULT_SEARCH_ENGINES),
  default_engine_id: 'google',
  background_image_url: '',
  background_image_enabled: 'false',
} as const;

export type SettingKey = keyof typeof DEFAULTS;

export type SettingsConfig = Settings;

const KEY_MAP: Record<keyof SettingsConfig, SettingKey> = {
  defaultCategoryVisibility: 'default_category_visibility',
  defaultBookmarkVisibility: 'default_bookmark_visibility',
  faviconProxyUrl: 'favicon_proxy_url',
  faviconProxyEnabled: 'favicon_proxy_enabled',
  searchEngines: 'search_engines',
  defaultEngineId: 'default_engine_id',
  backgroundImageUrl: 'background_image_url',
  backgroundImageEnabled: 'background_image_enabled',
};

const REVERSE_MAP: Record<SettingKey, keyof SettingsConfig> = {
  default_category_visibility: 'defaultCategoryVisibility',
  default_bookmark_visibility: 'defaultBookmarkVisibility',
  favicon_proxy_url: 'faviconProxyUrl',
  favicon_proxy_enabled: 'faviconProxyEnabled',
  search_engines: 'searchEngines',
  default_engine_id: 'defaultEngineId',
  background_image_url: 'backgroundImageUrl',
  background_image_enabled: 'backgroundImageEnabled',
};

const BUILTIN_ENGINE_IDS = new Set(DEFAULT_SEARCH_ENGINES.map((engine) => engine.id));

type SettingValue = string | boolean | SearchEngine[];

function parseSearchEngines(raw: string): SearchEngine[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      Array.isArray(parsed) &&
      parsed.length > 0 &&
      parsed.every(
        (item) =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as SearchEngine).id === 'string' &&
          typeof (item as SearchEngine).name === 'string' &&
          typeof (item as SearchEngine).url === 'string' &&
          typeof (item as SearchEngine).builtin === 'boolean',
      )
    ) {
      return parsed as SearchEngine[];
    }
  } catch {
    /* 损坏的 JSON 回退默认值 */
  }
  return DEFAULT_SEARCH_ENGINES;
}

export const MAX_SEARCH_ENGINES = 20;

/** 内置引擎不可删除且 builtin 标记不可被篡改：写入前补回缺失的内置项。 */
export function withBuiltinEngines(engines: SearchEngine[]): SearchEngine[] {
  const merged = engines.map((engine) =>
    BUILTIN_ENGINE_IDS.has(engine.id) ? { ...engine, builtin: true } : engine,
  );
  for (const builtin of DEFAULT_SEARCH_ENGINES) {
    if (!merged.some((engine) => engine.id === builtin.id)) {
      merged.push(builtin);
    }
  }
  return merged;
}

function parseValue(key: SettingKey, raw: string): SettingValue {
  if (key === 'default_category_visibility' || key === 'default_bookmark_visibility')
    return raw === 'public' ? 'public' : 'private';
  if (key === 'favicon_proxy_enabled' || key === 'background_image_enabled') {
    return raw === 'true';
  }
  if (key === 'search_engines') return parseSearchEngines(raw);
  return raw;
}

function toDbValue(key: SettingKey, value: SettingValue): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (key === 'search_engines') return JSON.stringify(value);
  return value as string;
}

/** 轻量读取单个默认权限键，避免新建书签/分类时扫描并反序列化整张设置表。 */
export async function getDefaultVisibility(
  db: DrizzleD1Database,
  key: 'default_category_visibility' | 'default_bookmark_visibility',
): Promise<Visibility> {
  const [row] = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, key))
    .limit(1);
  const raw = row?.value ?? DEFAULTS[key];
  return raw === 'public' ? 'public' : 'private';
}

/** 轻量读取图标代理配置，供书签列表与图标代理端点并发复用。 */
export async function getFaviconSettings(db: DrizzleD1Database): Promise<FaviconOpts> {
  const rows = await db
    .select({ key: settings.key, value: settings.value })
    .from(settings)
    .where(inArray(settings.key, ['favicon_proxy_url', 'favicon_proxy_enabled']));
  const map = new Map(rows.map((row) => [row.key, row.value]));
  return {
    faviconProxyUrl: map.get('favicon_proxy_url') ?? DEFAULTS.favicon_proxy_url,
    faviconProxyEnabled:
      (map.get('favicon_proxy_enabled') ?? DEFAULTS.favicon_proxy_enabled) === 'true',
  };
}

/** 单次轻量读取新建书签所需的图标代理与默认可见性配置，避免全表反序列化搜索引擎列表。 */
export async function getBookmarkCreateSettings(
  db: DrizzleD1Database,
): Promise<FaviconOpts & { defaultBookmarkVisibility: Visibility }> {
  const rows = await db
    .select({ key: settings.key, value: settings.value })
    .from(settings)
    .where(
      inArray(settings.key, [
        'favicon_proxy_url',
        'favicon_proxy_enabled',
        'default_bookmark_visibility',
      ]),
    );
  const map = new Map(rows.map((row) => [row.key, row.value]));
  const rawVisibility =
    map.get('default_bookmark_visibility') ?? DEFAULTS.default_bookmark_visibility;
  return {
    faviconProxyUrl: map.get('favicon_proxy_url') ?? DEFAULTS.favicon_proxy_url,
    faviconProxyEnabled:
      (map.get('favicon_proxy_enabled') ?? DEFAULTS.favicon_proxy_enabled) === 'true',
    defaultBookmarkVisibility: rawVisibility === 'public' ? 'public' : 'private',
  };
}

async function readRawSettings(db: DrizzleD1Database): Promise<SettingsConfig> {
  const rows = await db.select().from(settings);

  const map = new Map<string, string>();
  for (const row of rows) {
    map.set(row.key, row.value);
  }

  const result = {} as Record<keyof SettingsConfig, SettingValue>;
  for (const dbKey of Object.keys(DEFAULTS) as SettingKey[]) {
    const raw = map.get(dbKey) ?? DEFAULTS[dbKey];
    result[REVERSE_MAP[dbKey]] = parseValue(dbKey, raw);
  }

  return result as unknown as SettingsConfig;
}

export async function getSettings(
  db: DrizzleD1Database,
  iconSigner: IconProxySigner,
): Promise<SettingsConfig> {
  const config = await readRawSettings(db);
  return {
    ...config,
    searchEngines: await attachEngineIconProxies(iconSigner, config.searchEngines, config),
  };
}

export async function getPublicSettings(
  db: DrizzleD1Database,
  iconSigner: IconProxySigner,
): Promise<PublicSettings> {
  return toPublicSettings(await getSettings(db, iconSigner));
}

export async function updateSettings(
  db: DrizzleD1Database,
  partial: Partial<SettingsConfig>,
  iconSigner: IconProxySigner,
): Promise<SettingsConfig> {
  const input: Partial<SettingsConfig> =
    partial.searchEngines !== undefined
      ? { ...partial, searchEngines: withBuiltinEngines(partial.searchEngines) }
      : { ...partial };

  if (input.searchEngines !== undefined && input.searchEngines.length > MAX_SEARCH_ENGINES) {
    throw new ServiceError(
      400,
      'validation_error',
      `searchEngines must contain at most ${MAX_SEARCH_ENGINES} engines including built-ins`,
    );
  }

  if (input.searchEngines !== undefined || input.defaultEngineId !== undefined) {
    const current = await readRawSettings(db);
    const nextEngines = input.searchEngines ?? current.searchEngines;
    const nextDefaultId = input.defaultEngineId ?? current.defaultEngineId;
    if (!nextEngines.some((engine) => engine.id === nextDefaultId)) {
      throw new ServiceError(
        400,
        'validation_error',
        'defaultEngineId must exist in searchEngines',
      );
    }
  }

  const entries = Object.entries(input) as [keyof SettingsConfig, SettingValue][];

  const [first, ...rest] = entries.map(([configKey, value]) => {
    const dbKey = KEY_MAP[configKey];
    const dbValue = toDbValue(dbKey, value);
    return db
      .insert(settings)
      .values({ key: dbKey, value: dbValue })
      .onConflictDoUpdate({
        target: settings.key,
        set: { value: dbValue, updatedAt: sql`CURRENT_TIMESTAMP` },
      });
  });

  if (first !== undefined) {
    await db.batch([first, ...rest]);
  }

  return getSettings(db, iconSigner);
}
