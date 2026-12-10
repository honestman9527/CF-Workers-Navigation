// @vitest-environment jsdom
import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';

import { ImageWithFallback } from '@/components/ImageWithFallback';
import { bookmarkIconSrc, clearIconFailureCache, firstGlyph } from '@/lib/iconCache';

import { mount } from '../render';

beforeEach(() => {
  clearIconFailureCache();
});

describe('ImageWithFallback & iconCache', () => {
  it('remembers failed URLs across unmount/remount and sets referrerPolicy=no-referrer', async () => {
    const first = await mount(
      <ImageWithFallback
        src="/api/v1/icons/proxy?d=dead.example"
        width={24}
        height={24}
        fallback={<span data-testid="fb">D</span>}
      />,
    );
    const img = first.container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer');

    await act(() => {
      img?.dispatchEvent(new Event('error'));
    });
    expect(first.container.querySelector('img')).toBeNull();
    expect(first.container.textContent).toBe('D');
    await first.cleanup();

    // 重新挂载相同失败 URL 时直接命中失败缓存，不再渲染 <img> 重新发请求
    const second = await mount(
      <ImageWithFallback
        src="/api/v1/icons/proxy?d=dead.example"
        width={24}
        height={24}
        fallback={<span data-testid="fb">D</span>}
      />,
    );
    expect(second.container.querySelector('img')).toBeNull();
    expect(second.container.textContent).toBe('D');
    await second.cleanup();
  });

  it('handles Emoji surrogate pairs and respects explicit null iconProxyUrl', () => {
    expect(firstGlyph('🚀 Rocket')).toBe('🚀');
    expect(firstGlyph('  github')).toBe('G');
    expect(bookmarkIconSrc({ iconUrl: 'https://a.example/i.png', iconProxyUrl: null })).toBeNull();
    expect(
      bookmarkIconSrc({
        iconUrl: 'https://a.example/i.png',
        iconProxyUrl: '/api/v1/icons/proxy?d=a.example',
      }),
    ).toBe('/api/v1/icons/proxy?d=a.example');
    expect(bookmarkIconSrc({ iconUrl: 'https://a.example/i.png' })).toBe('https://a.example/i.png');
  });
});
