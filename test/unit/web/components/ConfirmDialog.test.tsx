import { expect, it, vi } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';

import { mount, pressKey } from '../render';

it('ConfirmDialog 在 busy=true 时拦截 Escape 关闭操作', async () => {
  const onOpenChange = vi.fn();
  await mount(
    <ConfirmDialog open busy title="删除分类" onOpenChange={onOpenChange} onConfirm={vi.fn()} />,
  );
  await pressKey(document, 'Escape');
  expect(onOpenChange).not.toHaveBeenCalledWith(false);
});
