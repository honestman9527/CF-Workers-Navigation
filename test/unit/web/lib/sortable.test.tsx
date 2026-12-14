// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useSortableList, type SortableLayout } from '@/lib/sortable';

import { click, mount } from '../render';

type DemoItem = { id: number; name: string };

function mockRect(el: HTMLElement, rect: Partial<DOMRect>) {
  const full = {
    left: 0,
    top: 0,
    right: rect.width ?? 100,
    bottom: rect.height ?? 40,
    width: rect.width ?? 100,
    height: rect.height ?? 40,
    x: rect.left ?? 0,
    y: rect.top ?? 0,
    toJSON: () => ({}),
    ...rect,
  } as DOMRect;
  el.getBoundingClientRect = () => full;
}

function domOrderIds(container: HTMLElement): number[] {
  return [...container.querySelectorAll<HTMLElement>('li[data-sortable-id]')].map((el) =>
    Number(el.dataset.sortableId),
  );
}

function SortableHarness({
  layout = 'vertical',
  onCommit,
  onAnimateReady,
}: {
  layout?: SortableLayout;
  onCommit: (ids: number[]) => void;
  onAnimateReady?: (animate: (ids: number[], statusText: string) => void) => void;
}) {
  const [items, setItems] = useState<DemoItem[]>([
    { id: 1, name: '一' },
    { id: 2, name: '二' },
    { id: 3, name: '三' },
  ]);

  const sortable = useSortableList({
    items,
    enabled: true,
    layout,
    getLabel: (item) => item.name,
    onCommitOrder: (nextIds) => {
      setItems((prev) => nextIds.map((id) => prev.find((item) => item.id === id)!));
      onCommit(nextIds);
    },
  });

  onAnimateReady?.(sortable.animateReorder);

  return (
    <div ref={sortable.setMarkerRef} className="relative">
      <p role="status" className="sr-only">
        {sortable.announcement}
      </p>
      <ol ref={sortable.setListRef} onFocus={sortable.onListFocus}>
        {sortable.orderedItems.map((item, index) => (
          <li key={item.id} {...sortable.getItemProps(item.id)}>
            <button type="button" {...sortable.getHandleProps(item, index)} className="drag-handle">
              手柄 {item.name}
            </button>
            <button
              type="button"
              ref={sortable.registerMoveButton(item.id, -1)}
              disabled={index === 0}
              onClick={() => sortable.moveBy(item.id, -1)}
            >
              上移 {item.name}
            </button>
            <button
              type="button"
              ref={sortable.registerMoveButton(item.id, 1)}
              disabled={index === sortable.orderedItems.length - 1}
              onClick={() => sortable.moveBy(item.id, 1)}
            >
              下移 {item.name}
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

let app: Awaited<ReturnType<typeof mount>>;

beforeEach(() => {
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(async () => {
  await app?.cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('支持指针拖拽排序并放置指示器定位，放回原槽位不触发提交，Esc 取消恢复', async () => {
  const onCommit = vi.fn();
  app = await mount(<SortableHarness onCommit={onCommit} />);
  const marker = app.container.firstElementChild as HTMLElement;
  const list = app.container.querySelector('ol') as HTMLElement;
  const rows = [...app.container.querySelectorAll('li')];

  mockRect(marker, { left: 0, top: 0, width: 300, height: 150, right: 300, bottom: 150 });
  mockRect(list, { left: 0, top: 0, width: 300, height: 150, right: 300, bottom: 150 });
  mockRect(rows[0], { left: 0, top: 0, width: 300, height: 40, right: 300, bottom: 40 });
  mockRect(rows[1], { left: 0, top: 50, width: 300, height: 40, right: 300, bottom: 90 });
  mockRect(rows[2], { left: 0, top: 100, width: 300, height: 40, right: 300, bottom: 140 });

  const handle1 = rows[0].querySelector<HTMLButtonElement>('.drag-handle')!;

  // 拖拽第一行到最后一行下方后松手 -> 应原子提交 [2, 3, 1]
  await act(() => {
    handle1.dispatchEvent(
      new MouseEvent('pointerdown', { button: 0, clientX: 20, clientY: 20, bubbles: true }),
    );
    document.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 20, clientY: 135, bubbles: true }),
    );
  });
  expect(document.documentElement.classList.contains('drag-reordering')).toBe(true);
  expect(marker.dataset.drop).toBe('horizontal');

  await act(() => {
    document.dispatchEvent(
      new MouseEvent('pointerup', { clientX: 20, clientY: 135, bubbles: true }),
    );
  });
  expect(document.documentElement.classList.contains('drag-reordering')).toBe(false);
  expect(marker.dataset.drop).toBeUndefined();
  expect(onCommit).toHaveBeenCalledTimes(1);
  expect(onCommit).toHaveBeenLastCalledWith([2, 3, 1]);

  // 拖拽后按 Escape 取消不提交新顺序
  const currentFirst = app.container.querySelector('li .drag-handle') as HTMLButtonElement;
  await act(() => {
    currentFirst.dispatchEvent(
      new MouseEvent('pointerdown', { button: 0, clientX: 20, clientY: 20, bubbles: true }),
    );
    document.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 20, clientY: 135, bubbles: true }),
    );
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(onCommit).toHaveBeenCalledTimes(1);
});

it('键盘拾取步进仅在内部预览且不污染外部状态，Esc 取消零提交恢复焦点，Space/失焦原子提交', async () => {
  const onCommit = vi.fn();
  app = await mount(<SortableHarness onCommit={onCommit} />);
  const rows = [...app.container.querySelectorAll('li')];
  const handle1 = rows[0].querySelector<HTMLButtonElement>('.drag-handle')!;

  // Space 拾取 -> ArrowDown 预览（DOM 实时重排，但不调用 onCommit）
  await act(() => {
    handle1.focus();
    handle1.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  });
  expect(handle1.getAttribute('aria-pressed')).toBe('true');
  await act(() => {
    handle1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  });
  expect(domOrderIds(app.container)).toEqual([2, 1, 3]);
  expect(onCommit).not.toHaveBeenCalled();

  // Escape 取消：丢弃内部预览草稿、恢复 [1, 2, 3] 与焦点，零外部回调
  await act(() => {
    handle1.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(handle1.getAttribute('aria-pressed')).toBe('false');
  expect(domOrderIds(app.container)).toEqual([1, 2, 3]);
  expect(document.activeElement).toBe(handle1);
  expect(onCommit).not.toHaveBeenCalled();

  // Space 拾取 -> ArrowDown -> Space 确认：单次原子提交 [2, 1, 3]
  await act(() => {
    handle1.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    handle1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    handle1.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  });
  expect(handle1.getAttribute('aria-pressed')).toBe('false');
  expect(domOrderIds(app.container)).toEqual([2, 1, 3]);
  expect(onCommit).toHaveBeenCalledTimes(1);
  expect(onCommit).toHaveBeenLastCalledWith([2, 1, 3]);

  // 失焦自动提交：拾取后下移再失焦触发原子提交
  await act(() => {
    handle1.focus();
    handle1.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    handle1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  });
  expect(domOrderIds(app.container)).toEqual([2, 3, 1]);
  expect(onCommit).toHaveBeenCalledTimes(1);
  await act(() => {
    handle1.blur();
  });
  expect(onCommit).toHaveBeenCalledTimes(2);
  expect(onCommit).toHaveBeenLastCalledWith([2, 3, 1]);

  // 边界移动按钮焦点接管：第 1 位（"三"）上移到第 0 位后焦点转到"下移 三"
  const upBtn = [...app.container.querySelectorAll<HTMLButtonElement>('button')].find(
    (btn) => btn.textContent === '上移 三',
  )!;
  const downBtn = [...app.container.querySelectorAll<HTMLButtonElement>('button')].find(
    (btn) => btn.textContent === '下移 三',
  )!;
  upBtn.focus();
  await click(upBtn);
  expect(upBtn.disabled).toBe(true);
  expect(document.activeElement).toBe(downBtn);

  // 单一 role="status" 在 500ms 防抖后合并播报
  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(app.container.querySelector('[role="status"]')?.textContent).toContain('第 1 / 3 位');
});

it('一键重排支持容器级作用域 View Transition、WAAPI FLIP 回退与减少动态偏好抑制', async () => {
  const onCommit = vi.fn();
  let triggerAnimate!: (ids: number[], statusText: string) => void;
  const matchMediaSpy = vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );

  // 1. 支持容器级 Element.prototype.startViewTransition
  const scopedVt = vi.fn((update: () => void) => {
    update();
    return { ready: Promise.resolve(), finished: Promise.resolve() };
  });
  const proto = Element.prototype as Element & { startViewTransition?: typeof scopedVt };
  const originalVt = proto.startViewTransition;
  proto.startViewTransition = scopedVt;

  try {
    app = await mount(
      <SortableHarness
        onCommit={onCommit}
        onAnimateReady={(fn) => {
          triggerAnimate = fn;
        }}
      />,
    );
    await act(async () => {
      triggerAnimate([3, 2, 1], '已按名称排序，共 3 项');
      await Promise.resolve();
    });
    expect(scopedVt).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenLastCalledWith([3, 2, 1]);
    expect(app.container.querySelector('[role="status"]')?.textContent).toBe(
      '已按名称排序，共 3 项',
    );
    const list = app.container.querySelector('ol') as HTMLElement;
    expect(list.dataset.vtSorting).toBeUndefined();

    // 2. 不支持容器级 View Transition 时回退到 WAAPI FLIP
    delete proto.startViewTransition;
    const rows = [...app.container.querySelectorAll<HTMLElement>('li')];
    const animateSpies = rows.map((row, idx) => {
      let called = false;
      mockRect(row, { top: idx * 40, bottom: idx * 40 + 36, left: 0, width: 100, height: 36 });
      const origRect = row.getBoundingClientRect;
      row.getBoundingClientRect = () => {
        if (!called) {
          called = true;
          return origRect();
        }
        return {
          ...origRect(),
          top: (2 - idx) * 40,
          bottom: (2 - idx) * 40 + 36,
        } as DOMRect;
      };
      const spy = vi.fn(() => ({ finished: Promise.resolve() }) as unknown as Animation);
      row.animate = spy;
      return spy;
    });

    await act(() => {
      triggerAnimate([1, 2, 3], '已恢复顺序，共 3 项');
    });
    expect(animateSpies.some((spy) => spy.mock.calls.length > 0)).toBe(true);
    expect(onCommit).toHaveBeenLastCalledWith([1, 2, 3]);

    // 3. prefers-reduced-motion: reduce 抑制视图过渡和位移动画
    proto.startViewTransition = scopedVt;
    scopedVt.mockClear();
    animateSpies.forEach((spy) => spy.mockClear());
    matchMediaSpy.mockImplementation(
      (query) =>
        ({
          matches: query.includes('prefers-reduced-motion'),
          media: query,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        }) as unknown as MediaQueryList,
    );
    await act(() => {
      triggerAnimate([2, 1, 3], '已重排，共 3 项');
    });
    expect(scopedVt).not.toHaveBeenCalled();
    expect(animateSpies.every((spy) => spy.mock.calls.length === 0)).toBe(true);
    expect(onCommit).toHaveBeenLastCalledWith([2, 1, 3]);
    expect(app.container.querySelector('[role="status"]')?.textContent).toBe('已重排，共 3 项');
  } finally {
    if (originalVt === undefined) delete proto.startViewTransition;
    else proto.startViewTransition = originalVt;
  }
});
