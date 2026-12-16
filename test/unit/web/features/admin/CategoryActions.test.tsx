import type { Category } from '@shared/api/types';

import { expect, it, vi } from 'vitest';

import { CategoryActions } from '@/features/admin/CategoryActions';

import { click, mount, pressKey } from '../../render';

const category: Category = {
  id: 1,
  name: '源分类',
  slug: 'source',
  parentId: null,
  systemKey: null,
  icon: null,
  sortOrder: 0,
  bookmarkCount: 0,
  visibility: 'private',
  effectiveVisibility: 'private',
};

function createCallbacks() {
  return {
    onCreate: vi.fn(),
    onRename: vi.fn(),
    onReorder: vi.fn(),
    onPermission: vi.fn(),
    onMove: vi.fn(),
    onDelete: vi.fn(),
  };
}

function menuItem(text: string) {
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (node) => node.textContent?.trim() === text,
  )!;
}

it.each([
  { text: '上移', key: 'onReorder' as const, args: [-1] },
  { text: '下移', key: 'onReorder' as const, args: [1] },
  { text: '访问权限', key: 'onPermission' as const, args: [] },
  { text: '删除', key: 'onDelete' as const, args: [] },
])('更多菜单触发 $text 对应回调', async ({ text, key, args }) => {
  const callbacks = createCallbacks();
  const { container } = await mount(
    <CategoryActions
      category={category}
      categories={[
        category,
        { ...category, id: 2, parentId: 1, name: '后代分类', slug: 'child' },
        { ...category, id: 3, name: '目标分类', slug: 'target' },
      ]}
      excludedIds={new Set([1, 2])}
      busy={false}
      {...callbacks}
    />,
  );
  const more = container.querySelector<HTMLButtonElement>('[aria-label="源分类 的更多操作"]')!;
  await click(more);
  expect(
    [...document.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent?.trim()),
  ).toEqual(['上移', '下移', '访问权限', '移动', '删除']);
  await click(menuItem(text));
  expect(callbacks[key]).toHaveBeenCalledWith(...args);
});

it('移动浮层排除自身及后代，Escape 与选择后恢复触发焦点', async () => {
  const callbacks = createCallbacks();
  const { container } = await mount(
    <CategoryActions
      category={category}
      categories={[
        category,
        { ...category, id: 2, parentId: 1, name: '后代分类', slug: 'child' },
        { ...category, id: 3, name: '目标分类', slug: 'target' },
      ]}
      excludedIds={new Set([1, 2])}
      busy={false}
      {...callbacks}
    />,
  );
  const more = container.querySelector<HTMLButtonElement>('[aria-label="源分类 的更多操作"]')!;
  await click(more);
  await click(menuItem('移动'));

  const rootBtn = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
    button.textContent?.includes('根目录'),
  )!;
  expect(rootBtn).toBeDefined();
  expect(document.querySelector('[role="menu"]')).toBeNull();
  const popup = rootBtn.closest('[role="dialog"], [data-slot="popover-content"]') ?? document.body;
  expect(popup.textContent).toContain('可能公开内容');
  expect(popup.textContent).not.toContain('后代分类');
  expect(popup.textContent).not.toContain('目标分类');

  await pressKey(document.activeElement!, 'Escape');
  expect(document.activeElement).toBe(more);

  await click(more);
  await click(menuItem('移动'));
  const target = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
    button.textContent?.includes('根目录'),
  )!;
  await click(target);
  expect(callbacks.onMove).toHaveBeenCalledWith(null);
  expect(document.activeElement).toBe(more);
});

it('请求期间禁用所有行内操作入口', async () => {
  const callbacks = createCallbacks();
  const { container } = await mount(
    <CategoryActions
      category={category}
      categories={[category]}
      excludedIds={new Set([1])}
      busy
      {...callbacks}
    />,
  );
  expect([...container.querySelectorAll('button')].every((button) => button.disabled)).toBe(true);
});

it('二级分类无新建子分类入口，移动仅列出合法一级目标', async () => {
  const callbacks = createCallbacks();
  const root = { ...category, id: 3, name: '目标分类', slug: 'target' };
  const child = { ...category, id: 2, parentId: 1, name: '叶子', slug: 'leaf' };
  const { container } = await mount(
    <CategoryActions
      category={child}
      categories={[category, child, root]}
      excludedIds={new Set([2])}
      busy={false}
      {...callbacks}
    />,
  );
  expect(container.querySelector('[title="新建子分类"]')).toBeNull();
  await click(container.querySelector<HTMLElement>('[aria-label="叶子 的更多操作"]')!);
  await click(menuItem('移动'));
  const target = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
    button.textContent?.includes('目标分类'),
  )!;
  await click(target);
  expect(callbacks.onMove).toHaveBeenCalledWith(3);
});

it('内置分类隐藏移动和删除菜单项，保留新建子分类、重命名、排序和访问权限', async () => {
  const callbacks = createCallbacks();
  const systemCategory: Category = {
    ...category,
    id: 9,
    name: '常用',
    slug: 'common',
    systemKey: 'common',
  };
  const { container } = await mount(
    <CategoryActions
      category={systemCategory}
      categories={[systemCategory]}
      excludedIds={new Set([9])}
      busy={false}
      {...callbacks}
    />,
  );
  expect(container.querySelector('[title="新建子分类"]')).not.toBeNull();
  expect(container.querySelector('[aria-label="重命名 常用"]')).not.toBeNull();
  await click(container.querySelector<HTMLElement>('[aria-label="常用 的更多操作"]')!);
  expect(
    [...document.querySelectorAll('[role="menuitem"]')].map((node) => node.textContent?.trim()),
  ).toEqual(['上移', '下移', '访问权限']);
});
