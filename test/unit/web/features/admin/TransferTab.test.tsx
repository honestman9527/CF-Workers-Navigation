import { act } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

import { api, ApiError } from '@/api/client';
import { TransferTab } from '@/features/admin/TransferTab';

import { buttonWithText, click, mount } from '../../render';

const mocks = vi.hoisted(() => ({ auth: { logout: vi.fn() } }));
vi.mock('@/features/auth/useAuthContext', () => ({ useAuthContext: () => mocks.auth }));
vi.mock('@/api/client', async () => {
  const { ApiError: RealApiError } = await import('@shared/api/client');
  return {
    api: { importDataAuto: vi.fn() },
    ApiError: RealApiError,
  };
});

let app: Awaited<ReturnType<typeof mount>>;
beforeEach(() => vi.clearAllMocks());

async function selectFile(file: File) {
  const input = app.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await act(() => {
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

it.each([false, true])('取消导入结束等待并恢复操作（已上传完成：%s）', async (processing) => {
  const abort = vi.fn();
  vi.mocked(api.importDataAuto).mockImplementation((_content, _strategy, progress) => {
    let reject!: (error: DOMException) => void;
    const promise = new Promise<never>((_, fail) => {
      reject = fail;
    });
    abort.mockImplementation(() => reject(new DOMException('取消', 'AbortError')));
    progress?.(processing ? 100 : 10, 100);
    return { promise, abort };
  });
  app = await mount(<TransferTab />);
  const file = new File(['[]'], 'original.json');
  Object.defineProperty(file, 'text', { value: () => Promise.resolve('[]') });
  await selectFile(file);
  await click(buttonWithText(app.container, '开始导入'));
  const progressBar = app.container.querySelector<HTMLProgressElement>('progress')!;
  expect(progressBar).not.toBeNull();
  if (processing) {
    expect(progressBar.hasAttribute('value')).toBe(false);
  } else {
    expect(progressBar.getAttribute('value')).toBe('10');
    expect(progressBar.getAttribute('max')).toBe('100');
  }
  expect(buttonWithText(app.container, '选择文件').disabled).toBe(true);
  await selectFile(new File(['{}'], 'other.json'));
  expect(app.container.textContent).toContain('original.json');
  expect(app.container.textContent).not.toContain('other.json');
  await click(buttonWithText(app.container, processing ? '停止等待' : '取消上传'));
  expect(abort).toHaveBeenCalledOnce();
  expect(buttonWithText(app.container, '选择文件').disabled).toBe(false);
  expect(buttonWithText(app.container, '开始导入').disabled).toBe(false);
  expect(app.container.textContent).toContain(processing ? '导入可能仍在继续' : '已取消上传');
  expect(app.container.textContent).not.toContain('导入失败');
});

it('读取文件时离开页面，读取完成后不会继续发送导入请求', async () => {
  app = await mount(<TransferTab />);
  let finishReading!: (value: string) => void;
  const file = new File(['[]'], 'original.json');
  Object.defineProperty(file, 'text', {
    value: () =>
      new Promise<string>((resolve) => {
        finishReading = resolve;
      }),
  });
  await selectFile(file);
  await click(buttonWithText(app.container, '开始导入'));
  const progressBar = app.container.querySelector<HTMLProgressElement>('progress')!;
  expect(progressBar).not.toBeNull();
  expect(progressBar.hasAttribute('value')).toBe(false);
  await app.cleanup();
  await act(async () => finishReading('[]'));
  expect(api.importDataAuto).not.toHaveBeenCalled();
});

it('导入完成显示分类提升数量，保持成功状态', async () => {
  vi.mocked(api.importDataAuto).mockReturnValue({
    promise: Promise.resolve({
      bookmarksCreated: 1,
      bookmarksSkipped: 0,
      bookmarksUpdated: 0,
      categoriesFlattened: 2,
      errors: [],
    }),
    abort: vi.fn(),
  });
  app = await mount(<TransferTab />);
  const file = new File(['{}'], 'deep.json');
  Object.defineProperty(file, 'text', { value: () => Promise.resolve('{}') });
  await selectFile(file);
  await click(buttonWithText(app.container, '开始导入'));
  expect(app.container.textContent).toContain('已将 2 个深层分类提升到二级');
  expect(app.container.textContent).not.toContain('导入失败');
});

it('导入返回 401 时触发登出，其他 ApiError 展示服务端错误提示', async () => {
  vi.mocked(api.importDataAuto)
    .mockImplementationOnce(() => ({
      promise: Promise.reject(new ApiError(413, '文件超过 10 MiB 上限', 'too_large')),
      abort: vi.fn(),
    }))
    .mockImplementationOnce(() => ({
      promise: Promise.reject(new ApiError(401, '会话已过期', 'unauthorized')),
      abort: vi.fn(),
    }));
  app = await mount(<TransferTab />);
  const file = new File(['{}'], 'large.json');
  Object.defineProperty(file, 'text', { value: () => Promise.resolve('{}') });
  await selectFile(file);
  await click(buttonWithText(app.container, '开始导入'));
  expect(app.container.textContent).toContain('文件过大（超过 10MB）');

  await click(buttonWithText(app.container, '开始导入'));
  expect(mocks.auth.logout).toHaveBeenCalledOnce();
});
