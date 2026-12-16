import type { Bookmark } from '../../src/shared/api/types';

import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, expect, it } from 'vitest';

import {
  adminHeaders,
  apiFetch,
  apiJson,
  createBookmark,
  listTags,
  resetDatabase,
} from './_helpers';

beforeEach(() => resetDatabase());

afterEach(async () => {
  await env.DB.prepare('DROP TRIGGER IF EXISTS fail_write').run();
});

async function failBefore(table: string, event: 'INSERT' | 'DELETE') {
  await env.DB.prepare(
    `CREATE TRIGGER fail_write BEFORE ${event} ON ${table}
     BEGIN SELECT RAISE(ABORT, 'injected write failure'); END`,
  ).run();
}

it('rolls back a new bookmark, new tags and its FTS entry when relation insertion fails', async () => {
  await failBefore('bookmark_tags', 'INSERT');
  const failed = await apiFetch('/bookmarks', {
    method: 'POST',
    headers: adminHeaders,
    body: JSON.stringify({
      title: 'AtomicCreate',
      url: 'https://atomic-create.example.com',
      tags: ['NewTag'],
    }),
  });
  expect(failed.status).toBe(500);

  for (const table of ['bookmarks', 'tags', 'bookmark_tags', 'bookmarks_fts']) {
    expect(await env.DB.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first('count')).toBe(0);
  }

  await env.DB.prepare('DROP TRIGGER fail_write').run();
  const created = await createBookmark({
    title: 'AtomicCreate',
    url: 'https://atomic-create.example.com',
    tags: ['NewTag'],
  });
  expect(created.tags).toEqual(['NewTag']);
});

it('rolls back edited fields, removed associations, new tags and FTS changes', async () => {
  const original = await createBookmark({
    title: 'OriginalAtomicTitle',
    url: 'https://atomic-edit.example.com',
    tags: ['OriginalTag'],
  });
  await failBefore('bookmark_tags', 'INSERT');

  const failed = await apiFetch(`/bookmarks/${original.id}`, {
    method: 'PUT',
    headers: adminHeaders,
    body: JSON.stringify({ title: 'ChangedAtomicTitle', tags: ['NewTag'] }),
  });
  expect(failed.status).toBe(500);

  const after = await apiJson<Bookmark>(`/bookmarks/${original.id}`, { headers: adminHeaders });
  expect(after).toEqual(original);
  expect((await listTags()).some((tag) => tag.slug === 'newtag')).toBe(false);
  expect(
    await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM bookmarks_fts WHERE bookmarks_fts MATCH 'ChangedAtomicTitle'",
    ).first('count'),
  ).toBe(0);
});

it.each(['merge', 'delete'] as const)(
  'rolls back tag %s when deleting the tag fails',
  async (operation) => {
    const bookmark = await createBookmark({
      title: 'Tagged',
      url: 'https://atomic-tag.example.com',
      tags: ['Source', 'Target'],
    });
    const tags = await listTags();
    const source = tags.find((tag) => tag.slug === 'source')!.id;
    const target = tags.find((tag) => tag.slug === 'target')!.id;

    await failBefore('tags', 'DELETE');
    const failed =
      operation === 'merge'
        ? await apiFetch(`/tags/${source}/merge`, {
            method: 'POST',
            headers: adminHeaders,
            body: JSON.stringify({ targetId: target }),
          })
        : await apiFetch(`/tags/${source}`, {
            method: 'DELETE',
            headers: adminHeaders,
          });
    expect(failed.status).toBe(500);

    const after = await apiJson<Bookmark>(`/bookmarks/${bookmark.id}`, { headers: adminHeaders });
    expect(after.tags.toSorted()).toEqual(['Source', 'Target']);
  },
);
