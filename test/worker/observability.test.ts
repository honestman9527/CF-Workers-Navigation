import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import app from '../../src/worker/app';
import { adminHeaders, createBookmark, resetDatabase } from './_helpers';

beforeEach(() => resetDatabase());
afterEach(() => vi.restoreAllMocks());

it('logs completed import counts and request correlation without leaking backup contents', async () => {
  const infoLog = vi.spyOn(console, 'info').mockImplementation(() => {});
  const response = await app.fetch(
    new Request('https://example.com/api/v1/transfer/import?format=json', {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({
        version: 2,
        bookmarks: [
          { title: 'private title', url: 'https://private.example.com', tags: ['private tag'] },
        ],
      }),
    }),
    env,
  );
  expect(response.status).toBe(200);
  const entries = infoLog.mock.calls.map(([entry]) => entry);
  expect(entries.length).toBeGreaterThan(0);
  expect(entries.at(-1)).toMatchObject({
    event: 'transfer',
    operation: 'import',
    outcome: 'success',
    format: 'json',
    durationMs: expect.any(Number),
    counts: { bookmarksCreated: 1, bookmarksSkipped: 0 },
  });
  expect(new Set(entries.map((entry) => entry.requestId)).size).toBe(1);
  expect(JSON.stringify(entries)).not.toMatch(
    /private title|private\.example|private tag|dev-password/,
  );
});

it.each(['json', 'html'] as const)(
  'logs %s HTTP export success only after consuming the response stream without leaking content',
  async (format) => {
    await createBookmark({
      title: 'private title',
      url: 'https://private.example.com',
    });
    const infoLog = vi.spyOn(console, 'info').mockImplementation(() => {});
    const response = await app.fetch(
      new Request(`https://example.com/api/v1/transfer/export?format=${format}`, {
        headers: adminHeaders,
      }),
      env,
    );
    expect(response.status).toBe(200);
    expect(infoLog.mock.calls.some(([entry]) => entry.outcome === 'success')).toBe(false);

    await response.text();
    const terminal = infoLog.mock.calls
      .map(([entry]) => entry)
      .filter((entry) => entry.event === 'transfer' && entry.outcome !== 'running');
    expect(terminal).toEqual([
      expect.objectContaining({
        operation: 'export',
        format,
        outcome: 'success',
        counts: { categoriesRead: 1, bookmarksRead: 1 },
      }),
    ]);
    expect(JSON.stringify(terminal)).not.toMatch(/private title|private\.example|dev-password/);
  },
);

it('records cancellation once and never reports a cancelled HTTP export as successful', async () => {
  await createBookmark({
    title: 'cancelled export',
    url: 'https://cancel-export.example.com',
  });
  const infoLog = vi.spyOn(console, 'info').mockImplementation(() => {});
  const response = await app.fetch(
    new Request('https://example.com/api/v1/transfer/export?format=json', {
      headers: adminHeaders,
    }),
    env,
  );
  expect(response.status).toBe(200);
  const reader = response.body!.getReader();
  await reader.read();
  await reader.cancel();
  const outcomes = infoLog.mock.calls
    .map(([entry]) => entry)
    .filter((entry) => entry.event === 'transfer' && entry.outcome !== 'running')
    .map((entry) => entry.outcome);
  expect(outcomes).toEqual(['cancelled']);
});

it('records invalid backup rejection without logging its text', async () => {
  const infoLog = vi.spyOn(console, 'info').mockImplementation(() => {});
  const response = await app.fetch(
    new Request('https://example.com/api/v1/transfer/import?format=json', {
      method: 'POST',
      headers: adminHeaders,
      body: 'private-backup-syntax',
    }),
    env,
  );
  expect(response.status).toBe(400);
  expect(infoLog).toHaveBeenCalledWith(
    expect.objectContaining({ event: 'transfer', outcome: 'rejected' }),
  );
  expect(JSON.stringify(infoLog.mock.calls)).not.toContain('private-backup-syntax');
});
