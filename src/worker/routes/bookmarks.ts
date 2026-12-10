import type { AppEnv } from '../types';

import { Hono } from 'hono';
import { z } from 'zod';

import {
  handleServiceError,
  idParamSchema,
  limitSchema,
  offsetSchema,
  parseBooleanQuery,
  parseJson,
  cursorSchema,
} from '../http';
import {
  attachBookmarkIconProxies,
  attachBookmarkIconProxy,
  buildSignedIconProxyUrl,
} from '../icon-proxy';
import { faviconUrlFor, fetchBookmarkMetadata } from '../metadata';
import {
  archiveBookmark,
  copyBookmark,
  createBookmark,
  deleteBookmark,
  getBookmark,
  listBookmarks,
  permanentlyDeleteBookmark,
  reorderBookmarks,
  restoreBookmark,
  searchBookmarks,
  updateBookmark,
} from '../services/bookmarks';
import { getFaviconSettings, getSettings } from '../settings';
import { httpUrlSchema } from '../validation';

const bookmarkInputSchema = z.object({
  visibility: z.enum(['public', 'private']).optional(),
  title: z.string().trim().min(1).max(200),
  url: httpUrlSchema(2048),
  description: z.string().max(2000).nullable().optional(),
  iconUrl: httpUrlSchema(2048).nullable().optional(),
  categoryId: z.number().int().positive().nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(30).optional(),
});

const bookmarkUpdateSchema = bookmarkInputSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, { message: 'At least one field is required' });

const metadataQuerySchema = httpUrlSchema(2048);

const viewSchema = z.enum(['active', 'archive', 'trash', 'all']).default('active');
const slugQuerySchema = z.string().trim().min(1).max(64).optional();
const reorderSchema = z.object({
  ids: z.array(z.number().int().positive()).max(500),
});
const copySchema = z.object({
  categoryId: z.number().int().positive().nullable(),
});
const bookmarksRoutes = new Hono<AppEnv>();

bookmarksRoutes.get('/search', async (c) => {
  try {
    const query = z.string().trim().min(1).max(100).parse(c.req.query('q'));
    const db = c.get('db');
    const [page, faviconOpts] = await Promise.all([
      searchBookmarks(
        db,
        query,
        {
          view: viewSchema.parse(c.req.query('view')),
          category: slugQuerySchema.parse(c.req.query('category')),
          categoryOnly: parseBooleanQuery(c.req.query('categoryOnly')),
          tag: slugQuerySchema.parse(c.req.query('tag')),
          untagged: parseBooleanQuery(c.req.query('untagged')),
          cursor: cursorSchema.parse(c.req.query('cursor')),
          limit: limitSchema.parse(c.req.query('limit')),
          offset: offsetSchema.parse(c.req.query('offset')),
        },
        c.get('authed'),
      ),
      getFaviconSettings(db),
    ]);
    return c.json({
      ...page,
      items: await attachBookmarkIconProxies(c.env, page.items, faviconOpts),
    });
  } catch (error) {
    return handleServiceError(c, error);
  }
});

bookmarksRoutes.get('/metadata', async (c) => {
  const url = metadataQuerySchema.parse(c.req.query('url'));
  const faviconOpts = await getFaviconSettings(c.get('db'));
  const result = await fetchBookmarkMetadata(url, faviconOpts);
  const iconProxyUrl = await buildSignedIconProxyUrl(c.env, {
    pageUrl: url,
    iconUrl: result.metadata.iconUrl,
    scope: 'private',
    faviconOpts,
  });
  return c.json({ ...result.metadata, iconProxyUrl });
});

bookmarksRoutes.get('/favicon', async (c) => {
  const url = metadataQuerySchema.parse(c.req.query('url'));
  const faviconOpts = await getFaviconSettings(c.get('db'));
  const iconUrl = faviconUrlFor(url, faviconOpts);
  const iconProxyUrl = await buildSignedIconProxyUrl(c.env, {
    pageUrl: url,
    iconUrl,
    scope: 'private',
    faviconOpts,
  });
  return c.json({
    url,
    iconUrl,
    iconProxyUrl,
    source: iconUrl ? ('proxy' as const) : ('none' as const),
  });
});

bookmarksRoutes.get('/', async (c) => {
  try {
    const db = c.get('db');
    const [page, faviconOpts] = await Promise.all([
      listBookmarks(
        db,
        {
          view: viewSchema.parse(c.req.query('view')),
          category: slugQuerySchema.parse(c.req.query('category')),
          categoryOnly: parseBooleanQuery(c.req.query('categoryOnly')),
          tag: slugQuerySchema.parse(c.req.query('tag')),
          untagged: parseBooleanQuery(c.req.query('untagged')),
          cursor: cursorSchema.parse(c.req.query('cursor')),
          limit: limitSchema.parse(c.req.query('limit')),
          offset: offsetSchema.parse(c.req.query('offset')),
        },
        c.get('authed'),
      ),
      getFaviconSettings(db),
    ]);
    return c.json({
      ...page,
      items: await attachBookmarkIconProxies(c.env, page.items, faviconOpts),
    });
  } catch (error) {
    return handleServiceError(c, error);
  }
});

bookmarksRoutes.post('/', async (c) => {
  const body = await parseJson(c);
  if (!body.ok) return body.response;
  try {
    const input = bookmarkInputSchema.parse(body.body);
    const db = c.get('db');
    const settings = await getSettings(db);
    if (input.iconUrl === undefined) {
      input.iconUrl = faviconUrlFor(input.url, settings) || null;
    }
    const created = await createBookmark(db, input, settings);
    return c.json(await attachBookmarkIconProxy(c.env, created, settings), 201);
  } catch (error) {
    return handleServiceError(c, error);
  }
});

bookmarksRoutes.post('/reorder', async (c) => {
  const body = await parseJson(c);
  if (!body.ok) return body.response;
  try {
    const input = reorderSchema.parse(body.body);
    await reorderBookmarks(c.get('db'), input.ids);
    return c.body(null, 204);
  } catch (error) {
    return handleServiceError(c, error);
  }
});

bookmarksRoutes.get('/:id{[0-9]+}', async (c) => {
  try {
    const db = c.get('db');
    const [bookmark, faviconOpts] = await Promise.all([
      getBookmark(db, idParamSchema.parse(c.req.param('id')), c.get('authed')),
      getFaviconSettings(db),
    ]);
    return c.json(await attachBookmarkIconProxy(c.env, bookmark, faviconOpts));
  } catch (error) {
    return handleServiceError(c, error);
  }
});

bookmarksRoutes.put('/:id', async (c) => {
  const body = await parseJson(c);
  if (!body.ok) return body.response;
  try {
    const db = c.get('db');
    const [updated, faviconOpts] = await Promise.all([
      updateBookmark(
        db,
        idParamSchema.parse(c.req.param('id')),
        bookmarkUpdateSchema.parse(body.body),
      ),
      getFaviconSettings(db),
    ]);
    return c.json(await attachBookmarkIconProxy(c.env, updated, faviconOpts));
  } catch (error) {
    return handleServiceError(c, error);
  }
});

bookmarksRoutes.post('/:id/copy', async (c) => {
  const body = await parseJson(c);
  if (!body.ok) return body.response;
  try {
    const input = copySchema.parse(body.body);
    const db = c.get('db');
    const [copied, faviconOpts] = await Promise.all([
      copyBookmark(db, idParamSchema.parse(c.req.param('id')), input.categoryId),
      getFaviconSettings(db),
    ]);
    return c.json(await attachBookmarkIconProxy(c.env, copied, faviconOpts), 201);
  } catch (error) {
    return handleServiceError(c, error);
  }
});

bookmarksRoutes.post('/:id/archive', async (c) => {
  try {
    const db = c.get('db');
    const [archived, faviconOpts] = await Promise.all([
      archiveBookmark(db, idParamSchema.parse(c.req.param('id'))),
      getFaviconSettings(db),
    ]);
    return c.json(await attachBookmarkIconProxy(c.env, archived, faviconOpts));
  } catch (error) {
    return handleServiceError(c, error);
  }
});

bookmarksRoutes.post('/:id/restore', async (c) => {
  try {
    const db = c.get('db');
    const [restored, faviconOpts] = await Promise.all([
      restoreBookmark(db, idParamSchema.parse(c.req.param('id'))),
      getFaviconSettings(db),
    ]);
    return c.json(await attachBookmarkIconProxy(c.env, restored, faviconOpts));
  } catch (error) {
    return handleServiceError(c, error);
  }
});

bookmarksRoutes.delete('/:id', async (c) => {
  try {
    await deleteBookmark(c.get('db'), idParamSchema.parse(c.req.param('id')));
    return c.body(null, 204);
  } catch (error) {
    return handleServiceError(c, error);
  }
});

bookmarksRoutes.delete('/:id/permanent', async (c) => {
  try {
    await permanentlyDeleteBookmark(c.get('db'), idParamSchema.parse(c.req.param('id')));
    return c.body(null, 204);
  } catch (error) {
    return handleServiceError(c, error);
  }
});

export default bookmarksRoutes;
