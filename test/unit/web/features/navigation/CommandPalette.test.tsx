import type { Bookmark } from '@shared/api/types';

import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { CommandPalette } from '@/features/navigation/CommandPalette';

import { click, fill, mount, pressKey } from '../../render';

vi.mock('@/api/client', async () => {
  const { ApiError } = await import('@shared/api/client');
  return {
    api: { searchBookmarks: vi.fn() },
    ApiError,
  };
});

function makeBookmark(id: number, title: string, url = `https://site-${id}.example.com`): Bookmark {
  return {
    id,
    title,
    url,
    description: null,
    iconUrl: null,
    iconProxyUrl: null,
    sortOrder: id,
    visibility: 'public',
    effectiveVisibility: 'public',
    categoryId: 1,
    categoryName: '工具',
    categorySlug: 'tools',
    tags: [],
    archivedAt: null,
    deletedAt: null,
    createdAt: '2026-01-01 00:00:00',
    updatedAt: '2026-01-01 00:00:00',
  };
}

function baseProps(overrides: Partial<Parameters<typeof CommandPalette>[0]> = {}) {
  return {
    open: true,
    onOpenChange: vi.fn(),
    roots: [],
    totals: new Map<number, number>(),
    tags: [{ id: 1, name: 'Workers', slug: 'workers', bookmarkCount: 2 }],
    recentBookmarks: [makeBookmark(1, 'Cloudflare')],
    theme: 'light' as const,
    resolvedTheme: 'light' as const,
    setTheme: vi.fn(),
    palette: 'indigo' as const,
    setPalette: vi.fn(),
    density: 'comfortable' as const,
    setDensity: vi.fn(),
    authed: true,
    onSelectCategory: vi.fn(),
    onSelectTag: vi.fn(),
    onOpenBookmark: vi.fn(),
    onCreateBookmark: vi.fn(),
    onAdmin: vi.fn(),
    onLogin: vi.fn(),
    onUnauthorized: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.useRealTimers();
});

it('提供完整 combobox ARIA 关联并在远程检索失败时展示错误告警', async () => {
  vi.useFakeTimers();
  vi.mocked(api.searchBookmarks).mockRejectedValueOnce(new Error('后端超时'));
  await mount(<CommandPalette {...baseProps()} />);

  const combobox = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  expect(combobox).not.toBeNull();
  expect(combobox.getAttribute('aria-expanded')).toBe('true');
  const listboxId = combobox.getAttribute('aria-controls');
  expect(listboxId).toBeTruthy();
  expect(document.getElementById(listboxId!)?.getAttribute('role')).toBe('listbox');

  const activeId = combobox.getAttribute('aria-activedescendant');
  expect(activeId).toBeTruthy();
  const activeOpt = document.getElementById(activeId!);
  expect(activeOpt?.getAttribute('role')).toBe('option');
  expect(activeOpt?.getAttribute('tabindex')).toBe('-1');

  await fill(combobox, 'zzzz-not-found');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('后端超时');
});

it('支持远程书签检索回车打开、#标签筛选、主题色与视图密度（含旧别名「紧凑」）切换', async () => {
  vi.useFakeTimers();
  const vite = makeBookmark(9, 'Vite 官方文档', 'https://vite.dev');
  vi.mocked(api.searchBookmarks).mockImplementation(async (query) => ({
    items: query === 'Vite' ? [vite] : [],
    nextCursor: null,
  }));

  const props = baseProps();
  await mount(<CommandPalette {...props} />);
  const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;

  // 1. 远程检索并回车打开
  await fill(input, 'Vite');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(220);
  });
  expect(api.searchBookmarks).toHaveBeenCalledWith(
    'Vite',
    expect.objectContaining({ view: 'active', limit: 8 }),
    expect.any(AbortSignal),
  );
  await pressKey(input, 'Enter');
  expect(props.onOpenBookmark).toHaveBeenCalledWith('https://vite.dev');

  // 2. #标签筛选
  await fill(input, '#workers');
  const tagOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((el) =>
    el.textContent?.includes('Workers'),
  )!;
  await click(tagOption);
  expect(props.onSelectTag).toHaveBeenCalledWith({ tag: 'workers', untagged: undefined });

  // 3. 主题色切换
  await fill(input, '翡翠森语');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(220);
  });
  await pressKey(input, 'Enter');
  expect(props.setPalette).toHaveBeenCalledWith('emerald');

  // 4. 视图密度（支持「图标视图」与旧别名「紧凑」）
  await fill(input, '图标视图');
  const iconOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((el) =>
    el.textContent?.includes('切换为图标视图'),
  )!;
  await click(iconOption);
  expect(props.setDensity).toHaveBeenCalledWith('compact');

  await fill(input, '紧凑');
  const aliasOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find((el) =>
    el.textContent?.includes('切换为图标视图'),
  )!;
  await click(aliasOption);
  expect(props.setDensity).toHaveBeenCalledTimes(2);
});
