import type { AppEnv } from '../types';

import { Hono } from 'hono';
import { z } from 'zod';

import { handleServiceError, parseBooleanQuery } from '../http';
import { getBootstrapPayload } from '../services/bootstrap';

const bootstrapQuerySchema = z.object({
  category: z.string().trim().min(1).max(64).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  tag: z.string().trim().min(1).max(64).optional(),
  mode: z.enum(['site', 'web']).optional(),
});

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

    return c.json(
      await getBootstrapPayload(
        c.get('db'),
        { ...query, untagged },
        c.get('authed'),
        c.get('iconSigner'),
      ),
    );
  } catch (error) {
    return handleServiceError(c, error);
  }
});

export default bootstrapRoutes;
