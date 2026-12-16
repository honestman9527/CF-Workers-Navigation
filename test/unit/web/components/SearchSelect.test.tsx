import { useState } from 'react';
import { expect, it, vi } from 'vitest';

import { DialogPanel } from '@/components/DialogPanel';
import { SearchSelect } from '@/components/ui/search-select';

import { click, fill, mount, pressKey } from '../render';

const options = [
  { value: '', label: '全部标签' },
  { value: 'react', label: 'React' },
  { value: 'reading', label: '阅读' },
];

it('SearchSelect 支持搜索、键盘选择、空结果与焦点恢复', async () => {
  const onChange = vi.fn();
  function Host() {
    const [value, setValue] = useState('');
    return (
      <SearchSelect
        options={options}
        value={value}
        label="按标签筛选"
        placeholder="搜索标签"
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
    );
  }
  const app = await mount(<Host />);
  const trigger = app.container.querySelector('button')!;
  await click(trigger);
  const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  await fill(input, 'rea');
  expect(document.querySelectorAll('[role="option"]')).toHaveLength(1);
  input.focus();
  await pressKey(input, 'ArrowDown');
  await pressKey(input, 'Enter');
  expect(onChange).toHaveBeenLastCalledWith('react');
  expect(trigger.textContent).toContain('React');
  expect(document.activeElement).toBe(trigger);

  await click(trigger);
  await fill(document.querySelector<HTMLInputElement>('input[role="combobox"]')!, '不存在');
  expect(document.querySelectorAll('[role="option"]')).toHaveLength(0);
  expect(document.body.textContent).toContain('没有匹配项');
  await pressKey(document.querySelector('input')!, 'Escape');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
});

it('SearchSelect 禁用时不能打开或改变筛选', async () => {
  const onChange = vi.fn();
  const app = await mount(
    <SearchSelect
      options={options}
      value=""
      label="标签筛选"
      placeholder="搜索标签"
      onChange={onChange}
      disabled
    />,
  );
  await click(app.container.querySelector('button')!);
  expect(document.querySelector('[role="listbox"]')).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

it('弹窗内 Escape 先关闭搜索浮层，保留弹窗', async () => {
  const onClose = vi.fn();
  await mount(
    <DialogPanel open title="编辑书签" onClose={onClose}>
      <SearchSelect
        options={options}
        value=""
        label="选择分类"
        placeholder="搜索分类"
        onChange={vi.fn()}
      />
    </DialogPanel>,
  );
  const trigger = document.querySelector<HTMLElement>('[aria-label="选择分类"]')!;
  await click(trigger);
  const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
  await pressKey(input, 'Escape');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(onClose).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(trigger);
});
