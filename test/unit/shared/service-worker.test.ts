import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

import { expect, it, vi } from 'vitest';

type WorkerEvent = {
  request?: { url: string; method: string; mode?: string };
  waitUntil?: (promise: Promise<unknown>) => void;
  respondWith?: (promise: Promise<Response>) => void;
};

function harness() {
  const origin = 'https://nav.example';
  const handlers = new Map<string, (event: WorkerEvent) => void>();
  const responses = new Map<string, Response>();
  const urlOf = (input: string | { url: string }) =>
    typeof input === 'string' ? input : input.url;
  const fetch = vi.fn(
    async (input: string | { url: string }) => new Response(`online ${urlOf(input)}`),
  );
  const cache = {
    async addAll(urls: string[]) {
      for (const url of urls) responses.set(url, await fetch(url));
    },
    async match(input: string | { url: string }) {
      return responses.get(urlOf(input))?.clone();
    },
    async put(input: string | { url: string }, response: Response) {
      responses.set(urlOf(input), response.clone());
    },
  };
  const source = readFileSync(
    new URL('../../../src/web/service-worker.js', import.meta.url),
    'utf8',
  )
    .replace('__NAV_BUILD__', 'test')
    .replace('__NAV_PRECACHE__', JSON.stringify(['/', '/assets/main-12345678.js']));
  runInNewContext(source, {
    URL,
    Response,
    fetch,
    caches: { open: async () => cache, keys: async () => [], delete: async () => true },
    self: {
      location: { origin },
      skipWaiting: async () => undefined,
      clients: { claim: async () => undefined },
      addEventListener: (type: string, handler: (event: WorkerEvent) => void) =>
        handlers.set(type, handler),
    },
  });
  return {
    fetch,
    async install() {
      let work: Promise<unknown> | undefined;
      handlers.get('install')!({
        waitUntil: (promise) => {
          work = promise;
        },
      });
      await work;
    },
    read(path: string, mode?: string, method = 'GET') {
      let response: Promise<Response> | undefined;
      handlers.get('fetch')!({
        request: { url: path.startsWith('https:') ? path : `${origin}${path}`, mode, method },
        respondWith: (promise) => {
          response = promise;
        },
      });
      return response;
    },
  };
}

it('安装预缓存应用壳，断网后访问已知 SPA 路由返回应用壳', async () => {
  const worker = harness();
  await worker.install();
  worker.fetch.mockRejectedValueOnce(new TypeError('Offline'));
  const response = await worker.read('/?category=tools', 'navigate');
  expect(await response?.text()).toBe('online /');
});

it('哈希资源首次在线读取后从缓存返回，减少重复下载', async () => {
  const worker = harness();
  const first = await worker.read('/assets/chunk-12345678.js');
  expect(await first?.text()).toContain('chunk-12345678.js');
  const second = await worker.read('/assets/chunk-12345678.js');
  expect(await second?.text()).toContain('chunk-12345678.js');
  expect(worker.fetch).toHaveBeenCalledTimes(1);
});

it('API、第三方请求、写操作和无哈希资源不由 Service Worker 缓存', () => {
  const worker = harness();
  expect(worker.read('/api/v1/bootstrap')).toBeUndefined();
  expect(worker.read('/api/v1/auth/me')).toBeUndefined();
  expect(worker.read('/api/v1/bookmarks', undefined, 'POST')).toBeUndefined();
  expect(worker.read('https://other.example/assets/chunk-12345678.js')).toBeUndefined();
  expect(worker.read('/sw.js')).toBeUndefined();
  expect(worker.fetch).not.toHaveBeenCalled();
});
