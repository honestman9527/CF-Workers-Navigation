import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('公开响应保存在 IndexedDB，内存模块重新加载后仍可读取', async () => {
  const first = await import('@/api/offline-cache');
  await first.publicResponseCache.write('public:/bookmarks', { items: [{ title: '公开网站' }] });
  vi.resetModules();
  const second = await import('@/api/offline-cache');
  await expect(second.publicResponseCache.read('public:/bookmarks')).resolves.toEqual({
    items: [{ title: '公开网站' }],
  });
});

it('七天后不再返回过期数据', async () => {
  const { publicResponseCache } = await import('@/api/offline-cache');
  const now = Date.now();
  await publicResponseCache.write('entry', { title: '公开网站' });
  vi.spyOn(Date, 'now').mockReturnValue(now + 8 * 86400_000);
  await expect(publicResponseCache.read('entry')).resolves.toBeUndefined();
});

it('最多保留 120 条响应，优先淘汰最旧记录', async () => {
  const { publicResponseCache } = await import('@/api/offline-cache');
  const clock = vi.spyOn(Date, 'now');
  for (let index = 0; index <= 120; index += 1) {
    clock.mockReturnValue(index * 1000);
    await publicResponseCache.write(`entry-${index}`, { title: `网站${index}` });
  }
  await expect(publicResponseCache.read('entry-0')).resolves.toBeUndefined();
  await expect(publicResponseCache.read('entry-1')).resolves.toEqual({ title: '网站1' });
  await expect(publicResponseCache.read('entry-120')).resolves.toEqual({ title: '网站120' });
});

it('总响应体超过 8 MiB 时淘汰旧记录', async () => {
  const { publicResponseCache } = await import('@/api/offline-cache');
  const now = Date.now();
  const value = 'a'.repeat(5 * 1024 * 1024);
  await publicResponseCache.write('older', value);
  vi.spyOn(Date, 'now').mockReturnValue(now + 1000);
  await publicResponseCache.write('newer', value);
  await expect(publicResponseCache.read('older')).resolves.toBeUndefined();
  await expect(publicResponseCache.read('newer')).resolves.toBe(value);
});

it('清除缓存会阻止先前尚未完成的写入恢复旧数据', async () => {
  const { publicResponseCache } = await import('@/api/offline-cache');
  const pending = publicResponseCache.write('late', { title: '旧值' });
  await publicResponseCache.clear();
  await pending;
  await expect(publicResponseCache.read('late')).resolves.toBeUndefined();
});

it('浏览器不提供 IndexedDB 时正常降级', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const { publicResponseCache } = await import('@/api/offline-cache');
  await publicResponseCache.write('entry', {});
  await expect(publicResponseCache.read('entry')).resolves.toBeUndefined();
  await expect(publicResponseCache.clear()).resolves.toBeUndefined();
});
