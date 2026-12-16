import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { TagsTab } from '@/features/admin/TagsTab';

import { buttonWithText, click, fill, mount } from '../../render';

vi.mock('@/features/auth/useAuthContext', () => ({
  useAuthContext: () => ({ logout: vi.fn() }),
}));
vi.mock('@/components/ui/toast', () => ({ pushToast: vi.fn() }));
vi.mock('@/api/client', async () => {
  const { ApiError } = await import('@shared/api/client');
  return {
    api: {
      getTags: vi.fn(),
      createTag: vi.fn(),
      updateTag: vi.fn(),
      mergeTag: vi.fn(),
    },
    ApiError,
  };
});

const tag = { id: 1, name: '现有标签', slug: 'existing', bookmarkCount: 2 };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.getTags).mockResolvedValue([tag]);
});

it('首次加载失败不显示空内容，重试成功恢复列表', async () => {
  vi.mocked(api.getTags).mockRejectedValueOnce(new Error('连接失败')).mockResolvedValueOnce([tag]);
  const { container } = await mount(<TagsTab />);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('连接失败');
  expect(container.textContent).not.toContain('还没有标签');
  await click(buttonWithText(container, '重试'));
  expect(container.textContent).toContain('现有标签');
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it('新建失败保留草稿，输入法组合回车不误提交，成功后关闭表单', async () => {
  vi.mocked(api.createTag)
    .mockRejectedValueOnce(new Error('失败'))
    .mockResolvedValueOnce({ id: 2, name: '新名称', slug: 'new', bookmarkCount: 0 });
  const { container } = await mount(<TagsTab />);
  await click(buttonWithText(container, '新建标签'));
  const input = container.querySelector<HTMLInputElement>('[aria-label="新标签名称"]')!;
  await fill(input, '新名称');
  await act(() =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
    ),
  );
  expect(api.createTag).not.toHaveBeenCalled();
  const save = container.querySelector<HTMLButtonElement>('[aria-label="确认创建"]')!;
  await click(save);
  expect(input.value).toBe('新名称');
  expect(container.textContent).toContain('操作失败，请重试');
  await click(save);
  expect(container.querySelector('[aria-label="新标签名称"]')).toBeNull();
});

it('重命名支持失败保留草稿、输入法防误触与取消退出', async () => {
  vi.mocked(api.updateTag)
    .mockRejectedValueOnce(new Error('失败'))
    .mockResolvedValueOnce({ ...tag, name: '新名称' });
  const { container } = await mount(<TagsTab />);
  await click(container.querySelector<HTMLButtonElement>('[aria-label="重命名 现有标签"]')!);
  const input = container.querySelector<HTMLInputElement>('[aria-label="重命名标签"]')!;
  await fill(input, '新名称');
  await act(() =>
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true }),
    ),
  );
  expect(api.updateTag).not.toHaveBeenCalled();
  await click(buttonWithText(container, '保存'));
  expect(input.value).toBe('新名称');
  await click(buttonWithText(container, '保存'));
  expect(container.querySelector('[aria-label="重命名标签"]')).toBeNull();

  await click(container.querySelector<HTMLButtonElement>('[aria-label="重命名 现有标签"]')!);
  await click(buttonWithText(container, '取消'));
  expect(container.querySelector('[aria-label="重命名标签"]')).toBeNull();
  expect(api.updateTag).toHaveBeenCalledTimes(2);
});

it('刷新失败保留已有列表与未保存的重命名输入', async () => {
  vi.mocked(api.getTags).mockResolvedValueOnce([tag]).mockRejectedValueOnce(new Error('刷新失败'));
  vi.mocked(api.createTag).mockResolvedValue({
    id: 2,
    name: '新增',
    slug: 'new',
    bookmarkCount: 0,
  });
  const { container } = await mount(<TagsTab />);
  await click(container.querySelector<HTMLButtonElement>('[aria-label="重命名 现有标签"]')!);
  await fill(container.querySelector<HTMLInputElement>('[aria-label="重命名标签"]')!, '未保存名称');
  await click(buttonWithText(container, '新建标签'));
  await fill(container.querySelector<HTMLInputElement>('[aria-label="新标签名称"]')!, '新增');
  await click(container.querySelector<HTMLButtonElement>('[aria-label="确认创建"]')!);
  expect(container.textContent).toContain('刷新失败');
  expect(container.querySelector<HTMLInputElement>('[aria-label="重命名标签"]')?.value).toBe(
    '未保存名称',
  );
});

it('标签合并使用单选目标，失败保留选择并可重试', async () => {
  vi.mocked(api.getTags).mockResolvedValue([
    tag,
    { ...tag, id: 2, name: '目标标签', slug: 'target' },
  ]);
  vi.mocked(api.mergeTag)
    .mockRejectedValueOnce(new Error('合并失败'))
    .mockResolvedValueOnce({ ...tag, id: 2, name: '目标标签', slug: 'target' });
  const { container } = await mount(<TagsTab />);
  await click(container.querySelector<HTMLButtonElement>('[aria-label="合并标签 现有标签"]')!);
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  const confirm = buttonWithText(dialog, '确认合并');
  expect(confirm.disabled).toBe(true);
  await click(dialog.querySelector<HTMLElement>('[role="radio"]')!);
  expect(confirm.disabled).toBe(false);
  await click(confirm);
  expect(dialog.textContent).toContain('操作失败，请重试');
  expect(dialog.querySelector('[role="radio"]')?.getAttribute('aria-checked')).toBe('true');
  await click(confirm);
  expect(api.mergeTag).toHaveBeenLastCalledWith(1, 2);
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it('只有一个标签时说明没有目标，不能合并', async () => {
  const { container } = await mount(<TagsTab />);
  await click(container.querySelector<HTMLButtonElement>('[aria-label="合并标签 现有标签"]')!);
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
  expect(dialog.textContent).toContain('没有可用的目标标签');
  expect(buttonWithText(dialog, '确认合并').disabled).toBe(true);
  expect(api.mergeTag).not.toHaveBeenCalled();
});
