// @vitest-environment jsdom
import type { Tag } from '@shared/api/types';

import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { FrontTagFilterBar } from '@/features/navigation/FrontTagFilterBar';

import { buttonWithText, click, fill, mount } from '../../render';

let app: Awaited<ReturnType<typeof mount>>;

afterEach(async () => {
  await app?.cleanup();
});

function makeTags(count: number): Tag[] {
  return Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    name: `标签${index + 1}`,
    slug: `tag-${index + 1}`,
    bookmarkCount: index + 1,
  }));
}

it('按热度降序展示最多 10 个快捷标签，支持已选长尾置前，并原地展开全部胶囊与内嵌筛选（点选保持展开）', async () => {
  const onChange = vi.fn();
  const tags: Tag[] = [
    ...makeTags(14),
    { id: 99, name: '零使用', slug: 'zero-tag', bookmarkCount: 0 },
  ];

  app = await mount(
    <FrontTagFilterBar
      tags={tags}
      loading={false}
      error={null}
      onRetry={vi.fn()}
      selectedTag="tag-1"
      onChange={onChange}
    />,
  );

  // 移除重复的独立下拉选择框
  expect(app.container.querySelector('[aria-label="标签筛选"]')).toBeNull();

  const toolbar = app.container.querySelector('[role="toolbar"][aria-label="快捷标签筛选"]')!;
  const chipButtons = [...toolbar.querySelectorAll('button')];
  const labels = chipButtons.map((btn) => btn.textContent);

  // 「全部」+ 长尾已选 tag-1 + 热门前 10 个（14..5）+ 「无标签」= 13 个
  expect(chipButtons).toHaveLength(13);
  expect(labels[0]).toContain('全部');
  expect(labels[1]).toContain('标签1');
  expect(chipButtons[1]!.getAttribute('aria-pressed')).toBe('true');
  expect(labels[2]).toContain('标签14');
  expect(labels.some((text) => text?.includes('零使用'))).toBe(false);

  // 再次点击当前已激活的标签胶囊会直接取消筛选
  await click(chipButtons[1]!);
  expect(onChange).toHaveBeenLastCalledWith({ tag: undefined, untagged: undefined });

  // 点击「全部标签」原地展开胶囊托盘，展示全部标签（含 0 计数标签）与内嵌筛选框
  const expandButton = app.container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  expect(expandButton.getAttribute('aria-expanded')).toBe('false');
  expect(expandButton.textContent).toContain('全部标签');
  expect(expandButton.textContent).toContain('+4');

  await click(expandButton);
  expect(expandButton.getAttribute('aria-expanded')).toBe('true');
  const tray = app.container.querySelector<HTMLElement>('[role="region"][aria-label="全部标签"]')!;
  expect(tray).not.toBeNull();
  expect(tray.textContent).toContain('零使用');

  // 内嵌筛选框可过滤标签，点击选中后保持托盘展开
  const filterInput = tray.querySelector<HTMLInputElement>('input[aria-label="筛选标签"]')!;
  await fill(filterInput, '零使用');
  const zeroChip = [...tray.querySelectorAll<HTMLButtonElement>('button.tag-chip')].find((btn) =>
    btn.textContent?.includes('零使用'),
  )!;
  expect(zeroChip).toBeTruthy();
  await click(zeroChip);
  expect(onChange).toHaveBeenLastCalledWith({ tag: 'zero-tag', untagged: undefined });
  expect(app.container.querySelector('[role="region"][aria-label="全部标签"]')).not.toBeNull();

  // 回车直接切换首个匹配标签并保持展开
  await fill(filterInput, '标签2');
  await act(() => {
    filterInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(onChange).toHaveBeenLastCalledWith({ tag: 'tag-2', untagged: undefined });
  expect(app.container.querySelector('[role="region"][aria-label="全部标签"]')).not.toBeNull();

  // Esc 先清空筛选词，再 Esc 收起托盘并恢复焦点至展开按钮
  await act(() => {
    filterInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(filterInput.value).toBe('');
  expect(app.container.querySelector('[role="region"][aria-label="全部标签"]')).not.toBeNull();

  await act(() => {
    tray.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(app.container.querySelector('[role="region"][aria-label="全部标签"]')).toBeNull();
  expect(expandButton.getAttribute('aria-expanded')).toBe('false');
});

it('支持无标签芯片再次点击取消、toolbar roving tabindex 键盘导航与错误重试', async () => {
  const onChange = vi.fn();
  const onRetry = vi.fn();
  const tags: Tag[] = [
    { id: 1, name: 'React', slug: 'react', bookmarkCount: 5 },
    { id: 2, name: 'TypeScript', slug: 'ts', bookmarkCount: 3 },
  ];

  app = await mount(
    <FrontTagFilterBar
      tags={tags}
      loading={false}
      error="标签读取失败"
      onRetry={onRetry}
      untagged
      onChange={onChange}
    />,
  );

  // 全部标签都已直接显示时，不渲染多余的「全部标签」展开按钮
  expect(app.container.querySelector('button[aria-expanded]')).toBeNull();

  const toolbar = app.container.querySelector('[role="toolbar"]')!;
  const buttons = [...toolbar.querySelectorAll<HTMLButtonElement>('button')];
  // untagged=true 时「无标签」紧跟「全部」之后并处于激活状态
  expect(buttons[1]!.textContent).toBe('无标签');
  expect(buttons[1]!.getAttribute('aria-pressed')).toBe('true');
  // 只有当前 tabStop 为 0，其余均为 -1
  expect(buttons.map((b) => b.tabIndex)).toEqual([-1, 0, -1, -1]);

  buttons[1]!.focus();
  await act(() => {
    toolbar.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  });
  expect(document.activeElement).toBe(buttons[2]);
  expect(buttons.map((b) => b.tabIndex)).toEqual([-1, -1, 0, -1]);

  await act(() => {
    toolbar.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  });
  expect(document.activeElement).toBe(buttons[3]);

  await act(() => {
    toolbar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  });
  expect(document.activeElement).toBe(buttons[0]);

  await click(buttons[1]!);
  expect(onChange).toHaveBeenLastCalledWith({ tag: undefined, untagged: undefined });

  await click(buttonWithText(app.container, '重试标签'));
  expect(onRetry).toHaveBeenCalledOnce();
});

it('含空格或标点标签在快捷条与展开托盘中均按跨端规范化恒等式识别激活并切换', async () => {
  const onChange = vi.fn();
  const tags: Tag[] = [
    { id: 1, name: 'Node.js', slug: 'nodejs', bookmarkCount: 5 },
    { id: 2, name: 'Web Dev', slug: 'web-dev', bookmarkCount: 4 },
    ...makeTags(10).map((t) => ({ ...t, id: t.id + 10 })),
  ];

  app = await mount(
    <FrontTagFilterBar
      tags={tags}
      loading={false}
      error={null}
      onRetry={vi.fn()}
      selectedTag="Web   Dev"
      onChange={onChange}
    />,
  );

  const toolbar = app.container.querySelector('[role="toolbar"][aria-label="快捷标签筛选"]')!;
  const webDevChips = [...toolbar.querySelectorAll<HTMLButtonElement>('button')].filter((btn) =>
    btn.textContent?.includes('Web Dev'),
  );
  // 不应因为 selectedTag 写法差异而重复生成第二个胶囊
  expect(webDevChips).toHaveLength(1);
  expect(webDevChips[0]!.getAttribute('aria-pressed')).toBe('true');

  // 再次点击取消筛选
  await click(webDevChips[0]!);
  expect(onChange).toHaveBeenLastCalledWith({ tag: undefined, untagged: undefined });

  // 展开全部标签托盘后，对应标签同样高亮并可点击取消
  const expandButton = app.container.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
  await click(expandButton);
  const tray = app.container.querySelector<HTMLElement>('[role="region"][aria-label="全部标签"]')!;
  const trayWebDev = [...tray.querySelectorAll<HTMLButtonElement>('button.tag-chip')].find((btn) =>
    btn.textContent?.includes('Web Dev'),
  )!;
  expect(trayWebDev.getAttribute('aria-pressed')).toBe('true');
  await click(trayWebDev);
  expect(onChange).toHaveBeenLastCalledWith({ tag: undefined, untagged: undefined });
});
