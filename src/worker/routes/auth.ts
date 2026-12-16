import type { AppEnv } from '../types';

import { Hono } from 'hono';
import { z } from 'zod';

import {
  clearSessionCookies,
  createSession,
  getAdminPassword,
  isSecureRequest,
  limitAuthAttempts,
  listSessions,
  revokeSession,
  sessionCookie,
  timingSafeEqual,
} from '../auth';
import { jsonError } from '../errors';
import { parseJson } from '../http';

const loginSchema = z.object({
  password: z.string().min(1).max(256),
  rememberDays: z.union([z.literal(7), z.literal(30)]).optional(),
});

const authRoutes = new Hono<AppEnv>();

authRoutes.post('/login', async (c) => {
  const limited = await limitAuthAttempts(c);
  if (limited) return limited;
  const adminPassword = getAdminPassword(c.env);
  if (!adminPassword) {
    console.error({ event: 'auth-misconfigured', requestId: c.get('requestId') });
    return jsonError(c, 500, 'internal_error', 'Authentication is not configured');
  }
  const body = await parseJson(c);
  if (!body.ok) {
    return body.response;
  }

  const input = loginSchema.parse(body.body);
  if (!(await timingSafeEqual(input.password, adminPassword))) {
    return jsonError(c, 401, 'unauthorized', 'Invalid password');
  }

  const session = await createSession(c.env, {
    rememberDays: input.rememberDays,
    userAgent: c.req.header('User-Agent'),
  });
  c.header(
    'Set-Cookie',
    sessionCookie(
      session.token,
      isSecureRequest(c.req.url),
      session.persistent,
      session.ttlSeconds,
    ),
  );
  return c.json({ ok: true });
});

authRoutes.post('/logout', async (c) => {
  await revokeSession(c.env, c.get('sessionId'));
  for (const cookie of clearSessionCookies(isSecureRequest(c.req.url))) {
    c.header('Set-Cookie', cookie, { append: true });
  }
  c.header('Clear-Site-Data', '"cookies"');
  return c.json({ ok: true });
});

authRoutes.get('/me', (c) => c.json({ ok: true }));

authRoutes.get('/sessions', async (c) => c.json(await listSessions(c.env, c.get('sessionId'))));

authRoutes.delete('/sessions/:id', async (c) => {
  const id = c.req.param('id');
  await revokeSession(c.env, id);
  if (id === c.get('sessionId')) {
    for (const cookie of clearSessionCookies(isSecureRequest(c.req.url))) {
      c.header('Set-Cookie', cookie, { append: true });
    }
  }
  return c.body(null, 204);
});

export default authRoutes;
