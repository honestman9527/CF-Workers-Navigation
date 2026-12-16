import { beforeEach, expect, it, vi } from 'vitest';

import { api } from '@/api/client';
import { OverviewTab } from '@/features/admin/OverviewTab';

import { buttonWithText, click, mount } from '../../render';

vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/features/auth/useAuthContext', () => ({
  useAuthContext: () => ({ logout: vi.fn() }),
}));
vi.mock('@/api/client', async () => {
  const { ApiError } = await import('@shared/api/client');
  return {
    api: { getAdminStats: vi.fn() },
    ApiError,
  };
});

beforeEach(() => {
  vi.resetAllMocks();
});

it('概览首次加载失败展示告警，重试成功恢复统计数据', async () => {
  vi.mocked(api.getAdminStats)
    .mockRejectedValueOnce(new Error('连接失败'))
    .mockResolvedValueOnce({
      bookmarks: { total: 8, active: 5, archived: 2, trash: 1 },
      categories: 1,
      tags: 1,
    });
  const { container } = await mount(<OverviewTab />);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain('连接失败');
  expect(container.textContent).not.toContain('当前共有');
  await click(buttonWithText(container, '重试'));
  expect(container.textContent).toContain('书签总数');
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(api.getAdminStats).toHaveBeenCalledTimes(2);
});
