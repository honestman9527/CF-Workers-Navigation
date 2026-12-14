import type {
  BootstrapFeedEntry,
  BootstrapOptions,
  BootstrapPayload,
  Category,
} from '../../shared/api/types';
import type { IconProxySigner } from '../icon-proxy';
import type { Db } from '../types';

import { UNCATEGORIZED_SLUG } from '../../shared/api/types';
import { COMMON_CATEGORY_SYSTEM_KEY } from '../../shared/category-rules';
import { toPublicSettings } from '../../shared/settings';
import { getSettings } from '../settings';
import { listBookmarks, searchBookmarks } from './bookmarks';
import { listCategories } from './categories';
import { listTags } from './tags';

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

export async function getBootstrapPayload(
  db: Db,
  options: BootstrapOptions,
  authed: boolean,
  iconSigner: IconProxySigner,
): Promise<BootstrapPayload> {
  const untagged = options.tag ? undefined : options.untagged ? true : undefined;

  const [fullSettings, categories, tags] = await Promise.all([
    getSettings(db, iconSigner),
    listCategories(db, authed),
    listTags(db, authed),
  ]);

  const searching = options.mode !== 'web' && Boolean(options.q || options.tag || untagged);
  let initialFeeds: BootstrapFeedEntry[] = [];

  if (searching) {
    const targetCategory =
      options.category &&
      options.category !== UNCATEGORIZED_SLUG &&
      !categories.some((item) => item.slug === options.category)
        ? undefined
        : options.category;
    const listOptions = {
      view: 'active' as const,
      category: targetCategory,
      tag: options.tag,
      untagged,
      limit: INITIAL_FEED_LIMIT,
    };
    const page = options.q
      ? await searchBookmarks(db, options.q, listOptions, authed, iconSigner, fullSettings)
      : await listBookmarks(db, listOptions, authed, iconSigner, fullSettings);
    initialFeeds = [
      {
        category: targetCategory,
        tag: options.tag,
        untagged,
        query: options.q,
        page,
      },
    ];
  } else if (options.category === UNCATEGORIZED_SLUG) {
    const page = await listBookmarks(
      db,
      { view: 'active', category: UNCATEGORIZED_SLUG, limit: INITIAL_FEED_LIMIT },
      authed,
      iconSigner,
      fullSettings,
    );
    initialFeeds = [{ category: UNCATEGORIZED_SLUG, page }];
  } else {
    const { root, selected } = resolveLandingTarget(categories, options.category);
    if (!root) {
      const page = await listBookmarks(
        db,
        { view: 'active', category: UNCATEGORIZED_SLUG, limit: INITIAL_FEED_LIMIT },
        authed,
        iconSigner,
        fullSettings,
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
            iconSigner,
            fullSettings,
          ),
        })),
      );
    }
  }

  return {
    authed,
    settings: toPublicSettings(fullSettings),
    categories,
    tags,
    initialFeeds,
    ...(authed
      ? {
          visibilityDefaults: {
            defaultCategoryVisibility: fullSettings.defaultCategoryVisibility,
            defaultBookmarkVisibility: fullSettings.defaultBookmarkVisibility,
          },
        }
      : {}),
  };
}
