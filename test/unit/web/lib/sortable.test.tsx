import { act, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { useSortableList, type SortableLayout } from '@/lib/sortable';

import { click, mount, pressKey } from '../render';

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

const originalScrollIntoView = Element.prototype.scrollIntoView;

beforeEach(() => {
  vi.useFakeTimers();
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  Element.prototype.scrollIntoView = originalScrollIntoView;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('指针拖拽支持跨槽位提交、放回原槽位零提交与 Esc 取消', async () => {
  const onCommit = vi.fn();
  const app = await mount(<SortableHarness onCommit={onCommit} />);
  const marker = app.container.firstElementChild as HTMLElement;
  const list = app.container.querySelector('ol') as HTMLElement;
  const rows = [...app.container.querySelectorAll('li')];

  mockRect(marker, { left: 0, top: 0, width: 300, height: 150, right: 300, bottom: 150 });
  mockRect(list, { left: 0, top: 0, width: 300, height: 150, right: 300, bottom: 150 });
  mockRect(rows[0], { left: 0, top: 0, width: 300, height: 40, right: 300, bottom: 40 });
  mockRect(rows[1], { left: 0, top: 50, width: 300, height: 40, right: 300, bottom: 90 });
  mockRect(rows[2], { left: 0, top: 100, width: 300, height: 40, right: 300, bottom: 140 });

  const handle1 = rows[0].querySelector<HTMLButtonElement>('.drag-handle')!;

  // 1. 拖离后放回原槽位松手：不触发提交
  await act(() => {
    handle1.dispatchEvent(
      new MouseEvent('pointerdown', { button: 0, clientX: 20, clientY: 20, bubbles: true }),
    );
    document.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 20, clientY: 135, bubbles: true }),
    );
    document.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 20, clientY: 10, bubbles: true }),
    );
    document.dispatchEvent(
      new MouseEvent('pointerup', { clientX: 20, clientY: 10, bubbles: true }),
    );
  });
  expect(onCommit).not.toHaveBeenCalled();
  expect(domOrderIds(app.container)).toEqual([1, 2, 3]);

  // 2. 拖到最后一行下方后松手：原子提交 [2, 3, 1]
  await act(() => {
    handle1.dispatchEvent(
      new MouseEvent('pointerdown', { button: 0, clientX: 20, clientY: 20, bubbles: true }),
    );
    document.dispatchEvent(
      new MouseEvent('pointermove', { clientX: 20, clientY: 135, bubbles: true }),
    );
    document.dispatchEvent(
      new MouseEvent('pointerup', { clientX: 20, clientY: 135, bubbles: true }),
    );
  });
  expect(onCommit).toHaveBeenCalledTimes(1);
  expect(onCommit).toHaveBeenLastCalledWith([2, 3, 1]);

  // 3. 拖拽中按 Escape 取消：不提交新顺序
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

it('键盘拾取步进仅在内部预览，Esc 取消零提交恢复焦点，Space/失焦原子提交并接管边界按钮焦点', async () => {
  const onCommit = vi.fn();
  const app = await mount(<SortableHarness onCommit={onCommit} />);
  const handle1 = app.container.querySelector<HTMLButtonElement>('li .drag-handle')!;

  handle1.focus();
  await pressKey(handle1, ' ');
  expect(handle1.getAttribute('aria-pressed')).toBe('true');

  await pressKey(handle1, 'ArrowDown');
  expect(domOrderIds(app.container)).toEqual([2, 1, 3]);
  expect(onCommit).not.toHaveBeenCalled();

  await pressKey(handle1, 'Escape');
  expect(handle1.getAttribute('aria-pressed')).toBe('false');
  expect(domOrderIds(app.container)).toEqual([1, 2, 3]);
  expect(document.activeElement).toBe(handle1);
  expect(onCommit).not.toHaveBeenCalled();

  await act(() => {
    handle1.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    handle1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    handle1.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
  });
  expect(handle1.getAttribute('aria-pressed')).toBe('false');
  expect(domOrderIds(app.container)).toEqual([2, 1, 3]);
  expect(onCommit).toHaveBeenCalledTimes(1);
  expect(onCommit).toHaveBeenLastCalledWith([2, 1, 3]);

  await act(() => {
    handle1.focus();
    handle1.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    handle1.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  });
  expect(domOrderIds(app.container)).toEqual([2, 3, 1]);
  expect(onCommit).toHaveBeenCalledTimes(1);
  await act(() => handle1.blur());
  expect(onCommit).toHaveBeenCalledTimes(2);
  expect(onCommit).toHaveBeenLastCalledWith([2, 3, 1]);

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

  await act(() => vi.advanceTimersByTimeAsync(500));
  expect(app.container.querySelector('[role="status"]')?.textContent).toContain('第 1 / 3 位');
});

it('一键重排优先使用容器级 View Transition 并播报状态', async () => {
  const onCommit = vi.fn();
  let triggerAnimate!: (ids: number[], statusText: string) => void;
  const scopedVt = vi.fn((update: () => void) => {
    update();
    return { ready: Promise.resolve(), finished: Promise.resolve() };
  });
  const proto = Element.prototype as Element & { startViewTransition?: typeof scopedVt };
  const originalVt = proto.startViewTransition;
  proto.startViewTransition = scopedVt;

  try {
    const app = await mount(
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
  } finally {
    if (originalVt === undefined) delete proto.startViewTransition;
    else proto.startViewTransition = originalVt;
  }
});

it('不支持容器级 View Transition 时回退到 WAAPI FLIP 动画', async () => {
  const onCommit = vi.fn();
  let triggerAnimate!: (ids: number[], statusText: string) => void;
  const proto = Element.prototype as Element & { startViewTransition?: unknown };
  const originalVt = proto.startViewTransition;
  delete proto.startViewTransition;

  try {
    const app = await mount(
      <SortableHarness
        onCommit={onCommit}
        onAnimateReady={(fn) => {
          triggerAnimate = fn;
        }}
      />,
    );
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
      triggerAnimate([3, 2, 1], '已恢复顺序，共 3 项');
    });
    expect(animateSpies.some((spy) => spy.mock.calls.length > 0)).toBe(true);
    expect(onCommit).toHaveBeenLastCalledWith([3, 2, 1]);
  } finally {
    if (originalVt !== undefined) proto.startViewTransition = originalVt;
  }
});

it('开启 prefers-reduced-motion 时跳过过渡动画直接完成重排与状态播报', async () => {
  const onCommit = vi.fn();
  let triggerAnimate!: (ids: number[], statusText: string) => void;
  const scopedVt = vi.fn((update: () => void) => {
    update();
    return { ready: Promise.resolve(), finished: Promise.resolve() };
  });
  const proto = Element.prototype as Element & { startViewTransition?: typeof scopedVt };
  const originalVt = proto.startViewTransition;
  proto.startViewTransition = scopedVt;

  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query) =>
      ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }) as unknown as MediaQueryList,
  );

  try {
    const app = await mount(
      <SortableHarness
        onCommit={onCommit}
        onAnimateReady={(fn) => {
          triggerAnimate = fn;
        }}
      />,
    );
    const animateSpies = [...app.container.querySelectorAll<HTMLElement>('li')].map((row) => {
      const spy = vi.fn(() => ({ finished: Promise.resolve() }) as unknown as Animation);
      row.animate = spy;
      return spy;
    });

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
