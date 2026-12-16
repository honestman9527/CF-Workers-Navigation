import type { AppEnv } from '../../src/worker/types';

import { env as workerEnv, exports } from 'cloudflare:workers';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { authContext, requireAuth, resetAuthLockoutsForTest } from '../../src/worker/auth';
import authRoutes from '../../src/worker/routes/auth';
import { apiFetch, resetDatabase } from './_helpers';

const testEnv = {
  ADMIN_PASSWORD: 'dev-password',
  SESSION_SECRET: 'dev-session-secret',
  DB: undefined as unknown as D1Database,
  AUTH_RATE_LIMITER: { limit: async () => ({ success: true }) },
  TEST_MIGRATIONS: [],
} satisfies AppEnv['Bindings'];

beforeEach(() => resetDatabase());

afterEach(() => {
  resetAuthLockoutsForTest();
  vi.restoreAllMocks();
});

describe('auth middleware', () => {
  it('rejects anonymous access', async () => {
    const app = new Hono<AppEnv>();
    app.use('*', authContext);
    app.get('/read', requireAuth, (c) => c.json({ ok: true }));

    const response = await app.request('/read', {}, testEnv);

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: 'unauthorized' },
    });
  });

  it('accepts a valid bearer token', async () => {
    const app = new Hono<AppEnv>();
    app.use('*', authContext);
    app.get('/read', requireAuth, (c) => c.json({ authed: c.get('authed') }));

    const response = await app.request(
      '/read',
      { headers: { Authorization: 'Bearer dev-password' } },
      testEnv,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ authed: true });
  });

  it('rejects an invalid bearer token', async () => {
    const app = new Hono<AppEnv>();
    app.use('*', authContext);
    app.get('/read', requireAuth, (c) => c.json({ ok: true }));

    const response = await app.request(
      '/read',
      { headers: { Authorization: 'Bearer wrong-password' } },
      testEnv,
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      error: { code: 'unauthorized' },
    });
  });

  it('never authenticates when ADMIN_PASSWORD is empty or missing', async () => {
    const testApp = new Hono<AppEnv>();
    testApp.use('*', authContext);
    testApp.route('/auth', authRoutes);
    testApp.get('/protected', requireAuth, (c) => c.json({ ok: true }));

    const brokenEnv = {
      ...workerEnv,
      ADMIN_PASSWORD: '',
      SESSION_SECRET: '',
    } as AppEnv['Bindings'];

    const emptyBearer = await testApp.request(
      '/protected',
      { headers: { Authorization: 'Bearer ' } },
      brokenEnv,
    );
    expect(emptyBearer.status).toBe(500);

    const nonEmptyBearer = await testApp.request(
      '/protected',
      { headers: { Authorization: 'Bearer anything' } },
      brokenEnv,
    );
    expect(nonEmptyBearer.status).toBe(500);

    const loginAttempt = await testApp.request(
      'https://example.com/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'anything' }),
      },
      brokenEnv,
    );
    expect(loginAttempt.status).toBe(500);
  });
});

describe('auth api', () => {
  it('caches session checks for at most 30 seconds and rejects expired JWTs', async () => {
    const prepare = vi.fn((query: string) => workerEnv.DB.prepare(query));
    const bindings = {
      ...workerEnv,
      DB: {
        prepare,
        batch: (statements: D1PreparedStatement[]) => workerEnv.DB.batch(statements),
      } as unknown as D1Database,
    };
    const app = new Hono<AppEnv>();
    app.use('*', authContext);
    app.use('/auth/me', requireAuth);
    app.route('/auth', authRoutes);
    const now = Date.now();
    const login = await app.request(
      'https://example.com/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.104' },
        body: JSON.stringify({ password: 'dev-password', rememberDays: 7 }),
      },
      bindings,
    );
    expect(login.status).toBe(200);
    const cookie = login.headers.get('Set-Cookie')!.split(';')[0];
    prepare.mockClear();
    for (let index = 0; index < 100; index += 1) {
      expect(
        (await app.request('/auth/me', { headers: { Cookie: cookie } }, bindings)).status,
      ).toBe(200);
    }
    expect(prepare).not.toHaveBeenCalled();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 31_000);
    expect((await app.request('/auth/me', { headers: { Cookie: cookie } }, bindings)).status).toBe(
      200,
    );
    expect(prepare).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(now + 8 * 86400_000);
    expect((await app.request('/auth/me', { headers: { Cookie: cookie } }, bindings)).status).toBe(
      401,
    );
  });

  it.each([undefined, 7, 30] as const)(
    'issues revocable JWT sessions with rememberDays=%s',
    async (rememberDays) => {
      const login = await apiFetch('/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Test Browser',
          'CF-Connecting-IP': `192.0.2.${rememberDays ?? 1}`,
        },
        body: JSON.stringify({ password: 'dev-password', rememberDays }),
      });
      expect(login.status).toBe(200);
      const setCookie = login.headers.get('Set-Cookie')!;
      const cookie = setCookie.split(';')[0];
      expect(cookie.split('=')[1].split('.')).toHaveLength(3);
      if (rememberDays) expect(setCookie).toContain(`Max-Age=${rememberDays * 86400}`);
      else expect(setCookie).not.toContain('Max-Age');
      const response = await apiFetch('/auth/sessions', { headers: { Cookie: cookie } });
      expect(response.status).toBe(200);
      const sessions =
        await response.json<
          Array<{ id: string; createdAt: number; expiresAt: number; persistent: boolean }>
        >();
      expect(sessions).toHaveLength(1);
      expect(sessions[0]).toMatchObject({
        userAgent: 'Test Browser',
        current: true,
        persistent: Boolean(rememberDays),
      });
      expect(sessions[0].expiresAt - sessions[0].createdAt).toBe((rememberDays ?? 7) * 86400);
      expect(sessions[0]).not.toHaveProperty('tokenHash');
      const revoked = await apiFetch(`/auth/sessions/${sessions[0].id}`, {
        method: 'DELETE',
        headers: { Cookie: cookie },
      });
      expect(revoked.status).toBe(204);
      expect((await apiFetch('/auth/me', { headers: { Cookie: cookie } })).status).toBe(401);
    },
  );

  it('lists separate logins, revokes one device and keeps the other session valid', async () => {
    const login = async (userAgent: string) => {
      const response = await apiFetch('/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': userAgent,
          'CF-Connecting-IP': userAgent === 'First' ? '192.0.2.101' : '192.0.2.102',
        },
        body: JSON.stringify({ password: 'dev-password', rememberDays: 7 }),
      });
      expect(response.status).toBe(200);
      return response.headers.get('Set-Cookie')!.split(';')[0];
    };
    const first = await login('First');
    const second = await login('Second');
    const list = await apiFetch('/auth/sessions', { headers: { Cookie: second } });
    const sessions = await list.json<Array<{ id: string; userAgent: string; current: boolean }>>();
    expect(sessions).toHaveLength(2);
    expect(sessions.find((session) => session.userAgent === 'Second')?.current).toBe(true);
    const target = sessions.find((session) => session.userAgent === 'First')!;
    expect(
      (
        await apiFetch(`/auth/sessions/${target.id}`, {
          method: 'DELETE',
          headers: { Cookie: second },
        })
      ).status,
    ).toBe(204);
    expect((await apiFetch('/auth/me', { headers: { Cookie: first } })).status).toBe(401);
    expect((await apiFetch('/auth/me', { headers: { Cookie: second } })).status).toBe(200);
    expect((await apiFetch('/auth/sessions')).status).toBe(401);
    const logout = await apiFetch('/auth/logout', { method: 'POST', headers: { Cookie: second } });
    expect(logout.status).toBe(200);
    expect((await apiFetch('/auth/me', { headers: { Cookie: second } })).status).toBe(401);
  });

  it('rejects unsupported persistence durations and altered JWTs', async () => {
    const invalid = await apiFetch('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'dev-password', rememberDays: 365 }),
    });
    expect(invalid.status).toBe(400);
    const login = await apiFetch('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.103' },
      body: JSON.stringify({ password: 'dev-password' }),
    });
    const cookie = login.headers.get('Set-Cookie')!.split(';')[0];
    const altered = cookie.slice(0, -6) + 'abcdef';
    expect((await apiFetch('/auth/me', { headers: { Cookie: altered } })).status).toBe(401);
  });

  it('returns a retryable 429 without setting a session when the login budget is exhausted', async () => {
    const limit = vi.fn(async () => ({ success: false }));
    const app = new Hono<AppEnv>();
    app.route('/auth', authRoutes);
    const response = await app.request(
      'https://example.com/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.10' },
        body: JSON.stringify({ password: 'dev-password' }),
      },
      { ...testEnv, AUTH_RATE_LIMITER: { limit } },
    );
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('60');
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(await response.json()).toMatchObject({ error: { code: 'rate_limited' } });
    expect(limit).toHaveBeenCalledOnce();
    expect(limit).toHaveBeenCalledWith({ key: expect.stringContaining('192.0.2.10') });
  });

  it('locks out Bearer guesses from the same IP after rate limit exhaustion while allowing unaffected IPs', async () => {
    const limit = vi.fn(async () => ({ success: false }));
    const app = new Hono<AppEnv>();
    app.use('*', authContext);
    app.get('/read', requireAuth, (c) => c.json({ ok: true }));
    const bindings = { ...testEnv, AUTH_RATE_LIMITER: { limit } };
    const wrong = await app.request(
      'https://example.com/read',
      { headers: { Authorization: 'Bearer wrong', 'CF-Connecting-IP': '192.0.2.50' } },
      bindings,
    );
    expect(wrong.status).toBe(429);
    const sameIpValid = await app.request(
      'https://example.com/read',
      { headers: { Authorization: 'Bearer dev-password', 'CF-Connecting-IP': '192.0.2.50' } },
      bindings,
    );
    expect(sameIpValid.status).toBe(429);
    const otherIpValid = await app.request(
      'https://example.com/read',
      { headers: { Authorization: 'Bearer dev-password', 'CF-Connecting-IP': '198.51.100.7' } },
      bindings,
    );
    expect(otherIpValid.status).toBe(200);
    expect(limit).toHaveBeenCalledTimes(1);
  });

  it('uses __Host-nav_session on HTTPS, clears cookies with Clear-Site-Data on logout, and blocks cross-site CSRF writes', async () => {
    const login = await apiFetch('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'dev-password' }),
    });
    expect(login.status).toBe(200);
    const setCookie = login.headers.get('Set-Cookie') ?? '';
    expect(setCookie).toContain('__Host-nav_session=');
    expect(setCookie).toContain('Secure');

    const cookiePair = setCookie.split(';')[0];
    const crossSite = await apiFetch('/bookmarks', {
      method: 'POST',
      headers: {
        Cookie: cookiePair,
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
      },
      body: JSON.stringify({ title: 'CSRF', url: 'https://csrf.example.com' }),
    });
    expect(crossSite.status).toBe(403);

    const wrongOrigin = await apiFetch('/bookmarks', {
      method: 'POST',
      headers: {
        Cookie: cookiePair,
        'Content-Type': 'application/json',
        Origin: 'https://sub.example.com',
      },
      body: JSON.stringify({ title: 'CSRF', url: 'https://csrf.example.com' }),
    });
    expect(wrongOrigin.status).toBe(403);

    const wrongContentType = await apiFetch('/bookmarks', {
      method: 'POST',
      headers: {
        Cookie: cookiePair,
        'Content-Type': 'text/plain',
      },
      body: JSON.stringify({ title: 'Plain', url: 'https://plain.example.com' }),
    });
    expect(wrongContentType.status).toBe(415);

    const logout = await apiFetch('/auth/logout', {
      method: 'POST',
      headers: { Cookie: cookiePair, 'Sec-Fetch-Site': 'same-origin' },
    });
    expect(logout.status).toBe(200);
    expect(logout.headers.get('Clear-Site-Data')).toBe('"cookies"');
  });

  it('logs in with the password and exposes /me', async () => {
    const login = await apiFetch('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'dev-password' }),
    });

    expect(login.status).toBe(200);
    const cookie = login.headers.get('Set-Cookie');
    expect(cookie).toContain('nav_session=');
    expect(cookie).toContain('HttpOnly');

    const me = await apiFetch('/auth/me', {
      headers: { Cookie: cookie?.split(';')[0] ?? '' },
    });
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({ ok: true });
  });

  it('accepts case-insensitive Bearer scheme and rejects wrong or oversized login passwords', async () => {
    const me = await apiFetch('/auth/me', {
      headers: { Authorization: 'bearer dev-password' },
    });
    expect(me.status).toBe(200);
    expect(me.headers.get('X-Request-Id')).toBeTruthy();

    const wrong = await apiFetch('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'nope' }),
    });
    expect(wrong.status).toBe(401);

    const oversized = await apiFetch('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'a'.repeat(300) }),
    });
    expect(oversized.status).toBe(400);
  });

  it('does not expose the legacy unversioned api alias', async () => {
    const response = await exports.default.fetch('https://example.com/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'dev-password' }),
    });

    expect(response.status).toBe(404);
  });
});
