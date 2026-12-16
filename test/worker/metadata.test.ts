import type { MetadataPreview, Settings } from '../../src/shared/api/types';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchBookmarkMetadata } from '../../src/worker/metadata';
import { adminHeaders, apiFetch, apiJson, authOnlyHeaders, resetDatabase } from './_helpers';

const faviconOpts = {
  faviconProxyUrl: 'https://icons.example.com/{domain}.ico',
  faviconProxyEnabled: true,
};

function stubHtmlFetch(html: string, headers: Record<string, string> = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(html, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            ...headers,
          },
        }),
    ),
  );
}

beforeEach(() => resetDatabase());

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('bookmark metadata parsing & SSRF protection', () => {
  it('does not include JSON-LD, scripts, or body text in the title', async () => {
    stubHtmlFetch(`
      <!doctype html>
      <html lang="en">
        <head>
          <title>Clean FamilyPro Title</title>
          <meta name="description" content="FamilyPro helps you save on ChatGPT, Netflix, Spotify &amp; more.">
          <meta name="keywords" content="Spotify family plan, Shared Netflix premium subscription, Spotify family plan">
          <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Polluted"}</script>
          <script>MXA.init({ id: "bad" })</script>
        </head>
        <body>Body text should not become the title.</body>
      </html>
    `);

    const result = await fetchBookmarkMetadata('https://familypro.io/', faviconOpts);
    expect(result.ok).toBe(true);

    expect(result.metadata.title).toBe('Clean FamilyPro Title');
    expect(result.metadata.title).not.toContain('@context');
    expect(result.metadata.title).not.toContain('MXA.init');
    expect(result.metadata.description).toBe(
      'FamilyPro helps you save on ChatGPT, Netflix, Spotify & more.',
    );
    expect(result.metadata.keywords).toEqual([
      'Spotify family plan',
      'Shared Netflix premium subscription',
    ]);
    expect(result.metadata.language).toBe('en');
    expect(result.metadata.iconUrl).toBe('https://icons.example.com/familypro.io.ico');
  });

  it('prefers clean social metadata and resolves favicon URLs', async () => {
    stubHtmlFetch(`
      <!doctype html>
      <html lang="zh-CN">
        <head>
          <title>LD士多-LinuxDo站点积分兑换中心LD士多-LinuxDo站点积分兑换中心MXA.init({ id: "bad" })</title>
          <meta property="og:title" content="LD士多-LinuxDo站点积分兑换中心LD士多-LinuxDo站点积分兑换中心">
          <meta property="og:description" content="在 LD士多 使用 Linux.do 社区积分兑换精选虚拟物品与服务。">
          <link rel="icon" href="/favicon.svg">
          <link rel="canonical" href="/store">
        </head>
      </html>
    `);

    const result = await fetchBookmarkMetadata('https://ldcstore.com/', faviconOpts);
    expect(result.ok).toBe(true);

    expect(result.metadata.title).toBe('LD士多-LinuxDo站点积分兑换中心');
    expect(result.metadata.title).not.toContain('MXA.init');
    expect(result.metadata.description).toBe(
      '在 LD士多 使用 Linux.do 社区积分兑换精选虚拟物品与服务。',
    );
    expect(result.metadata.iconUrl).toBe('https://ldcstore.com/favicon.svg');
    expect(result.metadata.metadata.canonical_url).toBe('https://ldcstore.com/store');
    expect(result.metadata.language).toBe('zh-cn');
  });

  it('ranks link icons properly and rejects mask-icon, unsafe protocol, or private-IP links', async () => {
    stubHtmlFetch(`<html><head>
      <title>Icon Priority</title>
      <link rel="mask-icon" href="/safari-pinned.svg">
      <link rel="icon" href="javascript:alert(1)">
      <link rel="apple-touch-icon" href="/apple.png">
      <link rel="shortcut icon" href="/fav.png">
    </head></html>`);

    const ranked = await fetchBookmarkMetadata('https://rank.example.com/', faviconOpts);
    expect(ranked.metadata.iconUrl).toBe('https://rank.example.com/fav.png');

    stubHtmlFetch(`<html><head>
      <title>Private Icon Smuggling</title>
      <link rel="icon" href="http://127.0.0.1:8080/internal.png">
    </head></html>`);
    const smuggled = await fetchBookmarkMetadata('https://smuggle.example.com/', {
      faviconProxyEnabled: false,
      faviconProxyUrl: 'https://icons.example.com/{domain}.ico',
    });
    expect(smuggled.metadata.iconUrl).toBe('');
  });

  it('falls back instead of parsing oversized responses', async () => {
    stubHtmlFetch('<html><head><title>Too Large</title></head></html>', {
      'Content-Length': String(5 * 1024 * 1024 + 1),
    });

    const result = await fetchBookmarkMetadata('https://large.example.com/page', faviconOpts);
    expect(result.ok).toBe(true);

    expect(result.metadata.partial).toBe(true);
    expect(result.metadata.title).toBe('large.example.com');
    expect(result.metadata.iconUrl).toBe('https://icons.example.com/large.example.com.ico');
  });

  it.each([new Error('Connection reset'), new DOMException('Timed out', 'TimeoutError')])(
    'falls back when the response body fails after its headers arrive: %s',
    async (error) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(error);
        },
      });
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(body, {
              headers: { 'Content-Type': 'text/html' },
            }),
        ),
      );
      const result = await fetchBookmarkMetadata('https://broken.example.com/page', faviconOpts);
      expect(result.ok).toBe(true);
      expect(result.metadata).toMatchObject({
        partial: true,
        title: 'broken.example.com',
        iconUrl: 'https://icons.example.com/broken.example.com.ico',
      });
    },
  );

  it('resolves relative links against the final URL across real manual redirect hops', async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual');
      const target = String(input);
      if (target === 'https://original.example.com/') {
        return new Response(null, {
          status: 301,
          headers: { Location: 'https://hop.example.com/next' },
        });
      }
      if (target === 'https://hop.example.com/next') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://destination.example.com/folder/page' },
        });
      }
      if (target === 'https://destination.example.com/folder/page') {
        return new Response(
          '<html><head><title>Moved</title><link rel="icon" href="icon.png"><link rel="canonical" href="./canonical"></head></html>',
          { status: 200, headers: { 'Content-Type': 'text/html' } },
        );
      }
      return new Response(null, { status: 404 });
    });
    vi.stubGlobal('fetch', fetchSpy);

    const result = await fetchBookmarkMetadata('https://original.example.com/', faviconOpts);
    expect(result.ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(result.metadata.url).toBe('https://original.example.com/');
    expect(result.metadata.iconUrl).toBe('https://destination.example.com/folder/icon.png');
    expect(result.metadata.metadata.canonical_url).toBe(
      'https://destination.example.com/folder/canonical',
    );
  });

  it('cancels an oversized streaming body after the bounded parse prefix', async () => {
    const cancel = vi.fn();
    const html = '<html><head><title>Bounded title</title></head><body>' + 'x'.repeat(600 * 1024);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(html));
      },
      cancel,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(body, {
            headers: { 'Content-Type': 'text/html' },
          }),
      ),
    );
    const result = await fetchBookmarkMetadata('https://bounded.example.com/', faviconOpts);
    expect(result.ok).toBe(true);
    expect(result.metadata.title).toBe('Bounded title');
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([
    'http://127.0.0.1/secret',
    'http://localhost:8787/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://192.168.1.1/',
    'http://10.0.0.1/',
    'http://[::1]/',
    'http://[::ffff:0:127.0.0.1]/',
    'http://[::127.0.0.1]/',
    'http://[64:ff9b::127.0.0.1]/',
    'http://[2002:7f00:0001::1]/',
    'http://[2001:db8::1]/',
    'http://[fec0::1]/',
  ])('blocks private metadata target without calling fetch: %s', async (target) => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const result = await fetchBookmarkMetadata(target, faviconOpts);
    expect(result.ok).toBe(true);
    expect(result.metadata.partial).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('blocks redirect hops to private networks and strips unsafe link protocols', async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual');
      const url = String(input);
      if (url === 'https://redirect-private.example.com/') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
        });
      }
      if (url === 'https://redirect-public.example.com/') {
        return new Response(null, {
          status: 301,
          headers: { Location: 'https://final.example.com/page' },
        });
      }
      return new Response(
        '<html><head><title>Safe Page</title><link rel="icon" href="javascript:alert(1)"><link rel="canonical" href="javascript:void(0)"></head></html>',
        { headers: { 'Content-Type': 'text/html' } },
      );
    });
    vi.stubGlobal('fetch', fetchSpy);

    const blocked = await fetchBookmarkMetadata(
      'https://redirect-private.example.com/',
      faviconOpts,
    );
    expect(blocked.ok).toBe(true);
    expect(blocked.metadata.partial).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const safe = await fetchBookmarkMetadata('https://redirect-public.example.com/', faviconOpts);
    expect(safe.ok).toBe(true);
    expect(safe.metadata.partial).toBeUndefined();
    expect(safe.metadata.title).toBe('Safe Page');
    expect(safe.metadata.iconUrl).toBe('https://icons.example.com/redirect-public.example.com.ico');
    expect(safe.metadata.metadata.canonical_url).toBe('');
  });
});

describe('GET /api/v1/bookmarks/metadata HTTP integration', () => {
  it('returns parsed metadata with a signed private iconProxyUrl for authenticated admins', async () => {
    stubHtmlFetch(`
      <!doctype html>
      <html>
        <head>
          <title>HTTP Metadata Site</title>
          <meta name="description" content="Integration description">
          <link rel="icon" href="/brand.png">
        </head>
      </html>
    `);

    const preview = await apiJson<MetadataPreview>(
      '/bookmarks/metadata?url=https%3A%2F%2Fhttp-meta.example.com%2Fdocs',
      { headers: authOnlyHeaders },
    );

    expect(preview).toMatchObject({
      url: 'https://http-meta.example.com/docs',
      title: 'HTTP Metadata Site',
      description: 'Integration description',
      iconUrl: 'https://http-meta.example.com/brand.png',
    });
    expect(preview.iconProxyUrl).toContain('/api/v1/icons/proxy?scope=private');
    expect(preview.iconProxyUrl).toContain(
      `u=${encodeURIComponent('https://http-meta.example.com/brand.png')}`,
    );
  });

  it('rejects invalid or unsafe URLs with 400', async () => {
    for (const bad of ['not-a-url', 'javascript:alert(1)', '']) {
      const res = await apiFetch(`/bookmarks/metadata?url=${encodeURIComponent(bad)}`, {
        headers: authOnlyHeaders,
      });
      expect(res.status).toBe(400);
    }
  });

  it('integrates with configured favicon proxy settings when the page has no explicit icon link', async () => {
    await apiJson<Settings>('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({
        faviconProxyEnabled: true,
        faviconProxyUrl: 'https://custom-proxy.example.com/{domain}.png',
      }),
    });

    stubHtmlFetch('<html><head><title>No Icon Page</title></head></html>');
    const withProxy = await apiJson<MetadataPreview>(
      '/bookmarks/metadata?url=https%3A%2F%2Fno-icon.example.com%2F',
      { headers: authOnlyHeaders },
    );
    expect(withProxy.iconUrl).toBe('https://custom-proxy.example.com/no-icon.example.com.png');
    expect(withProxy.iconProxyUrl).toContain('scope=private');
    expect(withProxy.iconProxyUrl).toContain('d=no-icon.example.com');

    await apiJson<Settings>('/settings', {
      method: 'PUT',
      headers: adminHeaders,
      body: JSON.stringify({ faviconProxyEnabled: false }),
    });
    const withoutProxy = await apiJson<MetadataPreview>(
      '/bookmarks/metadata?url=https%3A%2F%2Fno-icon.example.com%2F',
      { headers: authOnlyHeaders },
    );
    expect(withoutProxy.iconUrl).toBe('');
    expect(withoutProxy.iconProxyUrl).toBeNull();
  });
});
