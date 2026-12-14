import type { PublicSettings, Settings } from './api/types';

/** 完整设置向公开设置契约的唯一投影出口：仅保留前端公开安全字段。 */
export function toPublicSettings(settings: Pick<Settings, keyof PublicSettings>): PublicSettings {
  return {
    searchEngines: settings.searchEngines,
    defaultEngineId: settings.defaultEngineId,
    backgroundImageUrl: settings.backgroundImageUrl,
    backgroundImageEnabled: settings.backgroundImageEnabled,
  };
}
