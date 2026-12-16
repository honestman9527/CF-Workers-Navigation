import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { CategoriesTab } from '@/features/admin/CategoriesTab';

import { buttonWithText, click, fill, mount } from '../../render';

vi.mock('@/features/auth/useAuthContext', () => ({
  useAuthContext: () => ({ logout: vi.fn() }),
}));
vi.mock('@/components/ui/toast', () => ({ pushToast: vi.fn() }));
vi.mock('@/features/visibility/VisibilityField', async (original) => ({
  ...(await original<object>()),
  useVisibilityDefaults: () => ({ data: { defaultCategoryVisibility: 'private' }, error: null }),
}));
vi.mock('@/api/client', async () => {
  const { ApiError } = await import('@shared/api/client');
  return {
    api: {
      getCategories: vi.fn(),
      createCategory: vi.fn(),
      updateCategory: vi.fn(),
      reorderCategories: vi.fn(),
    },
    ApiError,
  };
});

const category = {
  id: 1,
  name: '现有分类',
  slug: 'existing',
  parentId: null,
  systemKey: null,
  icon: null,
  sortOrder: 0,
  bookmarkCount: 2,
  visibility: 'private' as const,
  effectiveVisibility: 'private' as const,
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.getCategories).mockResolvedValue([category]);
});

it('首次加载失败不显示空内容，重试成功恢复列表', async () => {
  vi.mocked(api.getCategories)
    .mockRejectedValueOnce(new Error('连接失败'))
    .mockResolvedValueOnce([category]);
  const { container } = await mount(<CategoriesTab />);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('连接失败');
  expect(container.textContent).not.toContain('还没有分类');
  await click(buttonWithText(container, '重试'));
  expect(container.textContent).toContain('现有分类');
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it('新建失败保留草稿，输入法组合回车不误提交，成功后关闭表单', async () => {
  vi.mocked(api.createCategory)
    .mockRejectedValueOnce(new Error('失败'))
    .mockResolvedValueOnce({ ...category, id: 2, name: '新名称', slug: 'new' });
  const { container } = await mount(<CategoriesTab />);
  await click(buttonWithText(container, '新建一级分类'));
  const input = container.querySelector<HTMLInputElement>('[aria-label="分类名称"]')!;
  await fill(input, '新名称');
  await act(() =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
    ),
  );
  expect(api.createCategory).not.toHaveBeenCalled();
  const save = container.querySelector<HTMLButtonElement>('[aria-label="确认创建"]')!;
  await click(save);
  expect(input.value).toBe('新名称');
  expect(container.textContent).toContain('操作失败，请重试');
  await click(save);
  expect(container.querySelector('[aria-label="分类名称"]')).toBeNull();
});

it('重命名支持失败保留草稿、输入法防误触与取消退出', async () => {
  vi.mocked(api.updateCategory)
    .mockRejectedValueOnce(new Error('失败'))
    .mockResolvedValueOnce({ ...category, name: '新名称' });
  const { container } = await mount(<CategoriesTab />);
  await click(container.querySelector<HTMLButtonElement>('[aria-label="重命名 现有分类"]')!);
  const input = container.querySelector<HTMLInputElement>('[aria-label="重命名分类"]')!;
  await fill(input, '新名称');
  await act(() =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
    ),
  );
  expect(api.updateCategory).not.toHaveBeenCalled();
  await click(buttonWithText(container, '保存'));
  expect(input.value).toBe('新名称');
  await click(buttonWithText(container, '保存'));
  expect(container.querySelector('[aria-label="重命名分类"]')).toBeNull();

  await click(container.querySelector<HTMLButtonElement>('[aria-label="重命名 现有分类"]')!);
  await click(buttonWithText(container, '取消'));
  expect(container.querySelector('[aria-label="重命名分类"]')).toBeNull();
  expect(api.updateCategory).toHaveBeenCalledTimes(2);
});

it('刷新失败保留已有列表与未保存的重命名输入', async () => {
  vi.mocked(api.getCategories)
    .mockResolvedValueOnce([category])
    .mockRejectedValueOnce(new Error('刷新失败'));
  vi.mocked(api.createCategory).mockResolvedValue({ ...category, id: 2, name: '新增', slug: 'n' });
  const { container } = await mount(<CategoriesTab />);
  await click(container.querySelector<HTMLButtonElement>('[aria-label="重命名 现有分类"]')!);
  await fill(container.querySelector<HTMLInputElement>('[aria-label="重命名分类"]')!, '未保存名称');
  await click(buttonWithText(container, '新建一级分类'));
  await fill(container.querySelector<HTMLInputElement>('[aria-label="分类名称"]')!, '新增');
  await click(container.querySelector<HTMLButtonElement>('[aria-label="确认创建"]')!);
  expect(container.textContent).toContain('刷新失败');
  expect(container.querySelector<HTMLInputElement>('[aria-label="重命名分类"]')?.value).toBe(
    '未保存名称',
  );
});

it('分类菜单排序刷新保留展开状态，新建子类入口自动展开父分类', async () => {
  const child = { ...category, id: 2, name: '已有子项', slug: 'child', parentId: 1 };
  const sibling = { ...category, id: 3, name: '另一个分类', slug: 'other', sortOrder: 1 };
  vi.mocked(api.getCategories).mockResolvedValue([category, child, sibling]);
  vi.mocked(api.reorderCategories).mockResolvedValue(undefined);
  const { container } = await mount(<CategoriesTab />);
  expect(container.textContent).not.toContain('已有子项');
  await click(container.querySelector<HTMLButtonElement>('[aria-label="展开分类 现有分类"]')!);
  await click(container.querySelector<HTMLButtonElement>('[aria-label="现有分类 的更多操作"]')!);
  const down = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (item) => item.textContent?.trim() === '下移',
  )!;
  await click(down);
  expect(api.reorderCategories).toHaveBeenCalledWith([3, 1]);
  expect(container.textContent).toContain('已有子项');
  await click(container.querySelector<HTMLButtonElement>('[aria-label="收起分类 现有分类"]')!);
  await click(
    container.querySelector<HTMLButtonElement>('[aria-label="在 现有分类 下新建子分类"]')!,
  );
  expect(container.textContent).toContain('已有子项');
  expect(container.querySelector('[aria-label="分类名称"]')).not.toBeNull();
});

it('分类图标选择器在点选图标后提交并关闭浮层', async () => {
  vi.mocked(api.updateCategory).mockResolvedValue({ ...category, icon: 'code' });
  const { container } = await mount(<CategoriesTab />);
  const trigger = container.querySelector<HTMLButtonElement>(
    '[aria-label="为 现有分类 选择图标"]',
  )!;
  await click(trigger);
  const iconBtn = document.querySelector<HTMLButtonElement>('button[aria-label="code"]')!;
  expect(iconBtn).not.toBeNull();
  await click(iconBtn);
  expect(api.updateCategory).toHaveBeenCalledWith(1, { icon: 'code' });
  expect(document.querySelector('button[aria-label="code"]')).toBeNull();
});
