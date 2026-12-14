import type {
  BootstrapFeedEntry,
  BootstrapOptions,
  BootstrapPayload,
} from '../../shared/api/types';
import type { IconProxySigner } from '../icon-proxy';
import type { Db } from '../types';

import { resolveNavigationLanding } from '../../shared/navigation';
import { toPublicSettings } from '../../shared/settings';
import { getSettings } from '../settings';
import { listBookmarks, searchBookmarks } from './bookmarks';
import { listCategories } from './categories';
import { listTags } from './tags';

const INITIAL_FEED_LIMIT = 100;

export async function getBootstrapPayload(
  db: Db,
  options: BootstrapOptions,
  authed: boolean,
  iconSigner: IconProxySigner,
): Promise<BootstrapPayload> {
  const [fullSettings, categories, tags] = await Promise.all([
    getSettings(db, iconSigner),
    listCategories(db, authed),
    listTags(db, authed),
  ]);

  const landing = resolveNavigationLanding(categories, options);
  const initialFeeds: BootstrapFeedEntry[] = await Promise.all(
    landing.eagerFeeds.map(async (scope) => {
      const listOptions = {
        view: 'active' as const,
        category: scope.category,
        categoryOnly: scope.categoryOnly,
        tag: scope.tag,
        untagged: scope.untagged,
        limit: INITIAL_FEED_LIMIT,
      };
      const page = scope.query
        ? await searchBookmarks(db, scope.query, listOptions, authed, iconSigner, fullSettings)
        : await listBookmarks(db, listOptions, authed, iconSigner, fullSettings);
      return {
        ...scope,
        page,
      };
    }),
  );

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
