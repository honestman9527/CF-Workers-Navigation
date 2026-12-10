import type { AppEnv } from '../types';

import { Hono } from 'hono';
import { z } from 'zod';

import { handleServiceError, parseJson } from '../http';
import { attachEngineIconProxies } from '../icon-proxy';
import { getSettings, MAX_SEARCH_ENGINES, updateSettings, withBuiltinEngines } from '../settings';
import { httpUrlSchema, isHttpUrl } from '../validation';

const engineSchema = z.object({
  id: z.string().trim().min(1).max(32),
  name: z.string().trim().min(1).max(40),
  url: httpUrlSchema(2048).refine(
    (value) => value.includes('{query}'),
    'URL must contain {query} placeholder',
  ),
  iconUrl: httpUrlSchema(2048).optional(),
  builtin: z.boolean(),
});

const settingsUpdateSchema = z
  .object({
    defaultCategoryVisibility: z.enum(['public', 'private']).optional(),
    defaultBookmarkVisibility: z.enum(['public', 'private']).optional(),
    faviconProxyUrl: httpUrlSchema(2048)
      .refine((value) => value.includes('{domain}'), 'URL must contain {domain} placeholder')
      .optional(),
    faviconProxyEnabled: z.boolean().optional(),
    searchEngines: z.array(engineSchema).min(1).max(MAX_SEARCH_ENGINES).optional(),
    defaultEngineId: z.string().trim().min(1).max(32).optional(),
    backgroundImageUrl: z
      .string()
      .trim()
      .max(2048)
      .optional()
      .superRefine((value, ctx) => {
        if (value === undefined || value === '') return;
        if (!isHttpUrl(value)) {
          ctx.addIssue({
            code: 'custom',
            message: 'Background image URL must be a valid http(s) URL',
          });
        }
      }),
    backgroundImageEnabled: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: 'At least one field is required',
  })
  .superRefine((value, ctx) => {
    if (value.searchEngines !== undefined) {
      const ids = value.searchEngines.map((engine) => engine.id);
      if (new Set(ids).size !== ids.length) {
        ctx.addIssue({
          code: 'custom',
          path: ['searchEngines'],
          message: 'Search engine ids must be unique',
        });
      }
      const merged = withBuiltinEngines(value.searchEngines);
      if (merged.length > MAX_SEARCH_ENGINES) {
        ctx.addIssue({
          code: 'custom',
          path: ['searchEngines'],
          message: `Search engines cannot exceed ${MAX_SEARCH_ENGINES} including built-ins`,
        });
      }
      if (
        value.defaultEngineId !== undefined &&
        !merged.some((engine) => engine.id === value.defaultEngineId)
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['defaultEngineId'],
          message: 'defaultEngineId must exist in searchEngines',
        });
      }
    }
  });

const settingsRoutes = new Hono<AppEnv>();

settingsRoutes.get('/public', async (c) => {
  const full = await getSettings(c.get('db'));
  const searchEngines = await attachEngineIconProxies(c.env, full.searchEngines, full);
  return c.json({
    searchEngines,
    defaultEngineId: full.defaultEngineId,
    backgroundImageUrl: full.backgroundImageUrl,
    backgroundImageEnabled: full.backgroundImageEnabled,
  });
});

settingsRoutes.get('/', async (c) => {
  const config = await getSettings(c.get('db'));
  return c.json({
    ...config,
    searchEngines: await attachEngineIconProxies(c.env, config.searchEngines, config),
  });
});

settingsRoutes.put('/', async (c) => {
  const body = await parseJson(c);
  if (!body.ok) {
    return body.response;
  }

  try {
    const input = settingsUpdateSchema.parse(body.body);
    const updated = await updateSettings(c.get('db'), input);
    return c.json({
      ...updated,
      searchEngines: await attachEngineIconProxies(c.env, updated.searchEngines, updated),
    });
  } catch (error) {
    return handleServiceError(c, error);
  }
});

export default settingsRoutes;
