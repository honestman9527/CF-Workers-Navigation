import type { AppEnv } from './types';

import { Hono } from 'hono';
import { ZodError } from 'zod';

import { API_V1_PREFIX } from '../shared/api/endpoints';
import {
  CATEGORY_DEPTH_CONSTRAINT,
  CATEGORY_DEPTH_MESSAGE,
  SYSTEM_CATEGORY_CONSTRAINT,
  SYSTEM_CATEGORY_MESSAGE,
} from '../shared/category-rules';
import { authContext, requireAuth } from './auth';
import { getDb } from './db';
import { jsonError, zodErrorMessage } from './errors';
import { createIconProxySigner } from './icon-proxy';
import { safeFailure } from './observability';
import adminRoutes from './routes/admin';
import authRoutes from './routes/auth';
import bookmarksRoutes from './routes/bookmarks';
import bootstrapRoutes from './routes/bootstrap';
import categoriesRoutes from './routes/categories';
import iconsRoutes from './routes/icons';
import settingsRoutes from './routes/settings';
import tagsRoutes from './routes/tags';
import transferRoutes from './routes/transfer';

const app = new Hono<AppEnv>();

const api = new Hono<AppEnv>();
api.route('/admin', adminRoutes);
api.route('/auth', authRoutes);
api.route('/bookmarks', bookmarksRoutes);
api.route('/bootstrap', bootstrapRoutes);
api.route('/categories', categoriesRoutes);
api.route('/icons', iconsRoutes);
api.route('/settings', settingsRoutes);
api.route('/tags', tagsRoutes);
api.route('/transfer', transferRoutes);

function matchErrorChain(error: unknown, needle: string): boolean {
  let cause: unknown = error;
  const seen = new Set<unknown>();
  while (cause instanceof Error && !seen.has(cause)) {
    seen.add(cause);
    if (cause.message.includes(needle)) return true;
    cause = cause.cause;
  }
  return false;
}

app.use('*', async (c, next) => {
  const requestId = crypto.randomUUID();
  c.set('requestId', requestId);
  c.header('X-Request-Id', requestId);
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'no-referrer');
  await next();
});

app.use(`${API_V1_PREFIX}/*`, async (c, next) => {
  const path = new URL(c.req.url).pathname.replace(/\/$/, '');
  if (!(c.req.method === 'GET' && path === `${API_V1_PREFIX}/icons/proxy`)) {
    c.header('Cache-Control', 'private, no-store');
  }
  await next();
});
app.use(`${API_V1_PREFIX}/*`, authContext);
app.use(`${API_V1_PREFIX}/*`, async (c, next) => {
  const method = c.req.method.toUpperCase();
  const isSafeMethod = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
  if (!isSafeMethod && c.get('authMethod') !== 'bearer') {
    c.header('Vary', 'Origin, Sec-Fetch-Site');
    const secFetchSite = c.req.header('Sec-Fetch-Site')?.trim().toLowerCase();
    if (secFetchSite && secFetchSite !== 'same-origin' && secFetchSite !== 'none') {
      return jsonError(c, 403, 'forbidden', 'Cross-site request blocked');
    }
    const origin = c.req.header('Origin')?.trim();
    if (origin && origin !== new URL(c.req.url).origin) {
      return jsonError(c, 403, 'forbidden', 'Cross-origin request blocked');
    }
  }
  await next();
});
app.use(`${API_V1_PREFIX}/*`, async (c, next) => {
  c.set('db', getDb(c.env));
  c.set('iconSigner', createIconProxySigner(c.env));
  await next();
});
app.use(`${API_V1_PREFIX}/*`, async (c, next) => {
  const path = new URL(c.req.url).pathname.replace(/\/$/, '');
  const publicRead =
    c.req.method === 'GET' &&
    ([
      'bootstrap',
      'bookmarks',
      'bookmarks/search',
      'categories',
      'icons/proxy',
      'tags',
      'settings/public',
    ].some((route) => path === `${API_V1_PREFIX}/${route}`) ||
      /^\/api\/v1\/bookmarks\/\d+$/.test(path));
  if (publicRead) {
    if (
      !c.get('authed') &&
      path.startsWith(`${API_V1_PREFIX}/bookmarks`) &&
      c.req.query('view') &&
      c.req.query('view') !== 'active'
    ) {
      return requireAuth(c, next);
    }
    await next();
    return;
  }
  if (path === `${API_V1_PREFIX}/auth/login` || path === `${API_V1_PREFIX}/auth/logout`) {
    await next();
    return;
  }
  return requireAuth(c, next);
});

app.get('/health', (c) => c.json({ ok: true }));
app.route(API_V1_PREFIX, api);

app.notFound((c) => jsonError(c, 404, 'not_found', 'Not found'));

app.onError((error, c) => {
  if (error instanceof ZodError) {
    return jsonError(c, 400, 'validation_error', zodErrorMessage(error));
  }

  if (matchErrorChain(error, CATEGORY_DEPTH_CONSTRAINT)) {
    return jsonError(c, 400, 'validation_error', CATEGORY_DEPTH_MESSAGE);
  }

  if (matchErrorChain(error, SYSTEM_CATEGORY_CONSTRAINT)) {
    return jsonError(c, 400, 'validation_error', SYSTEM_CATEGORY_MESSAGE);
  }

  if (matchErrorChain(error, 'UNIQUE constraint failed')) {
    return jsonError(c, 409, 'conflict', 'Unique constraint failed');
  }

  if (matchErrorChain(error, 'FOREIGN KEY constraint failed')) {
    return jsonError(c, 409, 'conflict', 'Referenced resource no longer exists');
  }

  console.error({
    event: 'request-error',
    requestId: c.get('requestId'),
    failure: safeFailure(error),
  });
  return jsonError(c, 500, 'internal_error', 'Internal server error');
});

export default app;
