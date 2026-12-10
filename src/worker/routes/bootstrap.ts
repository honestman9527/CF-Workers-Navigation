import type { BootstrapFeedEntry, BootstrapPayload, Category } from '../../shared/api/types';
import type { AppEnv } from '../types';

import { Hono } from 'hono';
import { z } from 'zod';

import { UNCATEGORIZED_SLUG } from '../../shared/api/types';
import { COMMON_CATEGORY_SYSTEM_KEY } from '../../shared/category-rules';
import { handleServiceError, parseBooleanQuery } from '../http';
import { attachBookmarkIconProxies, attachEngineIconProxies } from '../icon-proxy';
import { listBookmarks, searchBookmarks } from '../services/bookmarks';
import { listCategories } from '../services/categories';
import { listTags } from '../services/tags';
import { getSettings } from '../settings';

const bootstrapQuerySchema = z.object({
  category: z.string().trim().min(1).max(64).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  tag: z.string().trim().min(1).max(64).optional(),
  mode: z.enum(['site', 'web']).optional(),
});

const INITIAL_FEED_LIMIT = 100;
const MAX_BOOTSTRAP_GROUPS = 6;

function resolveLandingTarget(
  categories: Category[],
  requestedSlug?: string,
): { root?: Category; selected?: Category } {
  const roots = categories.filter((item) => item.parentId === null);
  const defaultRoot =
    roots.find((item) => item.systemKey === COMMON_CATEGORY_SYSTEM_KEY) ?? roots[0];
  if (!requestedSlug) {
    return { root: defaultRoot };
  }
  const matched = categories.find((item) => item.slug === requestedSlug);
  if (!matched) {
    return { root: defaultRoot };
  }
  if (matched.parentId === null) {
    return { root: matched, selected: matched };
  }
  const parent = roots.find((item) => item.id === matched.parentId);
  return parent ? { root: parent, selected: matched } : { root: defaultRoot };
}

const bootstrapRoutes = new Hono<AppEnv>();

bootstrapRoutes.get('/', async (c) => {
  try {
    const query = bootstrapQuerySchema.parse({
      category: c.req.query('category') || undefined,
      q: c.req.query('q') || undefined,
      tag: c.req.query('tag') || undefined,
      mode: c.req.query('mode') || undefined,
    });
    const rawUntagged = c.req.query('untagged');
    const untagged = query.tag
      ? undefined
      : parseBooleanQuery(rawUntagged === '' ? undefined : rawUntagged);
    const authed = c.get('authed');
    const db = c.get('db');

    const [fullSettings, categories, tags] = await Promise.all([
      getSettings(db),
      listCategories(db, authed),
      listTags(db, authed),
    ]);

    const searching = query.mode !== 'web' && Boolean(query.q || query.tag || untagged);
    let initialFeeds: BootstrapFeedEntry[] = [];

    if (searching) {
      const targetCategory =
        query.category &&
        query.category !== UNCATEGORIZED_SLUG &&
        !categories.some((item) => item.slug === query.category)
          ? undefined
          : query.category;
      const options = {
        view: 'active' as const,
        category: targetCategory,
        tag: query.tag,
        untagged: untagged ? true : undefined,
        limit: INITIAL_FEED_LIMIT,
      };
      const page = query.q
        ? await searchBookmarks(db, query.q, options, authed)
        : await listBookmarks(db, options, authed);
      initialFeeds = [
        {
          category: targetCategory,
          tag: query.tag,
          untagged: untagged ? true : undefined,
          query: query.q,
          page,
        },
      ];
    } else if (query.category === UNCATEGORIZED_SLUG) {
      const page = await listBookmarks(
        db,
        { view: 'active', category: UNCATEGORIZED_SLUG, limit: INITIAL_FEED_LIMIT },
        authed,
      );
      initialFeeds = [{ category: UNCATEGORIZED_SLUG, page }];
    } else {
      const { root, selected } = resolveLandingTarget(categories, query.category);
      if (!root) {
        const page = await listBookmarks(
          db,
          { view: 'active', category: UNCATEGORIZED_SLUG, limit: INITIAL_FEED_LIMIT },
          authed,
        );
        initialFeeds = [{ category: UNCATEGORIZED_SLUG, page }];
      } else {
        const children = categories.filter((item) => item.parentId === root.id);
        const allGroups = [root, ...children];
        const eagerGroups = allGroups.slice(0, MAX_BOOTSTRAP_GROUPS);
        if (selected && !eagerGroups.some((item) => item.id === selected.id)) {
          eagerGroups.push(selected);
        }
        initialFeeds = await Promise.all(
          eagerGroups.map(async (group) => ({
            category: group.slug,
            categoryOnly: true,
            page: await listBookmarks(
              db,
              {
                view: 'active',
                category: group.slug,
                categoryOnly: true,
                limit: INITIAL_FEED_LIMIT,
              },
              authed,
            ),
          })),
        );
      }
    }

    const [proxiedEngines, proxiedFeeds] = await Promise.all([
      attachEngineIconProxies(c.env, fullSettings.searchEngines, fullSettings),
      Promise.all(
        initialFeeds.map(async (entry) => ({
          ...entry,
          page: {
            ...entry.page,
            items: await attachBookmarkIconProxies(c.env, entry.page.items, fullSettings),
          },
        })),
      ),
    ]);

    const payload: BootstrapPayload = {
      authed,
      settings: {
        searchEngines: proxiedEngines,
        defaultEngineId: fullSettings.defaultEngineId,
        backgroundImageUrl: fullSettings.backgroundImageUrl,
        backgroundImageEnabled: fullSettings.backgroundImageEnabled,
      },
      categories,
      tags,
      initialFeeds: proxiedFeeds,
      ...(authed
        ? {
            visibilityDefaults: {
              defaultCategoryVisibility: fullSettings.defaultCategoryVisibility,
              defaultBookmarkVisibility: fullSettings.defaultBookmarkVisibility,
            },
          }
        : {}),
    };

    return c.json(payload);
  } catch (error) {
    return handleServiceError(c, error);
  }
});

export default bootstrapRoutes;
