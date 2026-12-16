import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createApiClient, invalidateApiReadCaches, setApiCacheScope } from '@shared/api/client';

function json(value: unknown, authenticated = 'false', status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json', 'X-Nav-Authenticated': authenticated },
  });
}

function setup() {
  const saved = new Map<string, unknown>();
  const storage = {
    read: async (key: string) => saved.get(key),
    write: async (key: string, value: unknown) => {
      saved.set(key, value);
    },
    clear: async () => {
      saved.clear();
    },
  };
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockImplementation(async () => json({ items: [], nextCursor: null }));
  const client = createApiClient({ fetch, cachePublicReads: true, publicResponseCache: storage });
  return { client, fetch, saved };
}

beforeEach(() => {
  setApiCacheScope('public');
  invalidateApiReadCaches();
});

afterEach(() => {
  invalidateApiReadCaches();
  setApiCacheScope('public');
  vi.restoreAllMocks();
});

it('100 次相同的公开读取只发出 1 次网络请求，超过 60 秒重新读取', async () => {
  const { client, fetch } = setup();
  const now = Date.now();
  for (let index = 0; index < 100; index += 1) {
    await expect(client.getBookmarks()).resolves.toEqual({ items: [], nextCursor: null });
  }
  expect(fetch).toHaveBeenCalledTimes(1);
  vi.spyOn(Date, 'now').mockReturnValue(now + 61_000);
  await client.getBookmarks();
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('合并同时读取，一个调用方取消不会取消另一个调用方', async () => {
  const { client, fetch } = setup();
  let finish!: (response: Response) => void;
  fetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const controller = new AbortController();
  const first = client.getBookmarks(undefined, controller.signal);
  const second = client.getBookmarks();
  const rejected = expect(first).rejects.toMatchObject({ name: 'AbortError' });
  controller.abort();
  await rejected;
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(false);
  finish(json({ items: [], nextCursor: null }));
  await expect(second).resolves.toMatchObject({ items: [] });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('没有订阅者时取消网络请求且不持久化迟到响应', async () => {
  const { client, fetch, saved } = setup();
  let finish!: (response: Response) => void;
  fetch.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const controller = new AbortController();
  const pending = client.getBookmarks(undefined, controller.signal);
  const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  controller.abort();
  await rejected;
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
  finish(json({ items: [{ title: '迟到数据' }], nextCursor: null }));
  await Promise.resolve();
  await client.getBookmarks();
  expect([...saved.values()]).not.toContainEqual(
    expect.objectContaining({ items: [{ title: '迟到数据' }] }),
  );
  expect(fetch).toHaveBeenCalledTimes(2);
});

it('网络失败时读取已浏览的公开内容，HTTP 鉴权错误保持原错误', async () => {
  const { client, fetch } = setup();
  const now = Date.now();
  await client.getBookmarks();
  vi.spyOn(Date, 'now').mockReturnValue(now + 61_000);
  fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await expect(client.getBookmarks()).resolves.toEqual({ items: [], nextCursor: null });
  fetch.mockResolvedValueOnce(
    json({ error: { message: 'Expired', code: 'unauthorized' } }, 'false', 401),
  );
  await expect(client.getBookmarks()).rejects.toMatchObject({ status: 401 });
});

it('管理员响应和没有公开身份标记的响应不进入持久缓存', async () => {
  const { client, fetch, saved } = setup();
  fetch.mockImplementation(async () =>
    json({ items: [{ title: '私有数据' }], nextCursor: null }, 'true'),
  );
  await client.getBookmarks();
  await client.getBookmarks();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(saved.size).toBe(0);
  fetch.mockResolvedValueOnce(
    new Response('{}', { headers: { 'Content-Type': 'application/json' } }),
  );
  await client.getCategories();
  expect(saved.size).toBe(0);
});

it('登录状态隔离公开缓存，管理员请求不可离线回退', async () => {
  const { client, fetch } = setup();
  await client.getBookmarks();
  setApiCacheScope('admin');
  fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await expect(client.getBookmarks()).rejects.toThrow('Failed to fetch');
  setApiCacheScope('public');
  await client.getBookmarks();
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('成功写入清除缓存，失败写入保留缓存，鉴权检查始终请求服务端', async () => {
  const { client, fetch, saved } = setup();
  await client.getBookmarks();
  fetch.mockResolvedValueOnce(json({ error: { message: 'Invalid' } }, 'true', 400));
  await expect(client.createTag('bad')).rejects.toMatchObject({ status: 400 });
  await client.getBookmarks();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(saved.size).toBe(1);
  await client.createTag('good');
  expect(saved.size).toBe(0);
  await client.getBookmarks();
  expect(fetch).toHaveBeenCalledTimes(4);
  await client.me();
  await client.me();
  expect(fetch).toHaveBeenCalledTimes(6);
});

it('bootstrap 每次重新确认身份，避免缓存的访客身份遮蔽新登录', async () => {
  const { client, fetch } = setup();
  fetch.mockResolvedValueOnce(json({ authed: false }));
  await client.getBootstrap();
  fetch.mockResolvedValueOnce(json({ authed: true }, 'true'));
  await expect(client.getBootstrap()).resolves.toMatchObject({ authed: true });
  expect(fetch).toHaveBeenCalledTimes(2);
});
