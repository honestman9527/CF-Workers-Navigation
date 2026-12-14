// @vitest-environment jsdom
import type { Bookmark, Category } from '@shared/api/types';

import { act, useState } from 'react';
import { expect, it, vi } from 'vitest';

import { DialogPanel } from '@/components/DialogPanel';
import { BookmarkCopyPicker } from '@/features/categories/BookmarkCopyPicker';
import { CategoryPicker } from '@/features/categories/CategoryPicker';
import { CategoryTreeSelect } from '@/features/categories/CategoryTreeSelect';

import { buttonWithText, click, fill, mount } from '../../render';

const baseCategory: Category = {
  id: 1,
  name: '云服务',
  slug: 'cloud',
  parentId: null,
  systemKey: null,
  icon: null,
  sortOrder: 0,
  bookmarkCount: 1,
  visibility: 'public',
  effectiveVisibility: 'public',
};

const categories: Category[] = [
  baseCategory,
  {
    ...baseCategory,
    id: 2,
    name: '云存储',
    slug: 'storage',
    parentId: 1,
    visibility: 'private',
    effectiveVisibility: 'private',
  },
  {
    ...baseCategory,
    id: 3,
    name: '云服务器',
    slug: 'server',
    parentId: 1,
    sortOrder: 1,
  },
  {
    ...baseCategory,
    id: 4,
    name: '开发',
    slug: 'dev',
    sortOrder: 1,
  },
  {
    ...baseCategory,
    id: 10,
    name: '常用',
    slug: 'common',
    systemKey: 'common',
    sortOrder: -1,
  },
];

async function key(target: Element, keyName: string) {
  await act(() =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: keyName, bubbles: true, cancelable: true }),
    ),
  );
}

const rows = () => [...document.querySelectorAll<HTMLElement>('[role="treeitem"]')];

it('直接消费领域分类列表：折叠与选择分离，搜索自动展开父级并恢复原折叠状态', async () => {
  const onChange = vi.fn();
  function Host() {
    const [value, setValue] = useState<number | null>(null);
    return (
      <CategoryPicker
        categories={categories.filter((item) => item.id !== 10)}
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
      />
    );
  }
  const app = await mount(<Host />);
  try {
    const trigger = app.container.querySelector('button')!;
    await click(trigger);
    expect(rows()).toHaveLength(3);
    await click(document.querySelector<HTMLElement>('[aria-label="展开 云服务"]')!);
    expect(onChange).not.toHaveBeenCalled();
    expect(rows()).toHaveLength(5);
    await click(document.querySelector<HTMLElement>('[aria-label="收起 云服务"]')!);
    const input = document.querySelector<HTMLInputElement>('input')!;
    await fill(input, '云服务 存储');
    expect(rows()).toHaveLength(2);
    expect(rows()[0].getAttribute('aria-expanded')).toBe('true');
    expect(rows()[1].textContent).toContain('云服务 / 云存储');
    expect(rows()[1].querySelector('[aria-label="仅登录可见"]')).not.toBeNull();
    await fill(input, '');
    expect(rows()).toHaveLength(3);
    await fill(input, '存储');
    await key(input, 'ArrowDown');
    await key(document.activeElement!, 'ArrowDown');
    await key(document.activeElement!, 'Enter');
    expect(onChange).toHaveBeenLastCalledWith(2);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.textContent).toContain('云服务 / 云存储');
    await click(trigger);
    expect(rows()).toHaveLength(5);
    expect(document.querySelector<HTMLInputElement>('input')?.value).toBe('');
    expect(
      rows().find((row) => row.getAttribute('aria-selected') === 'true')?.textContent,
    ).toContain('云存储');
  } finally {
    await app.cleanup();
  }
});

it('两层分类树支持完整键盘导航、空结果、Escape 及禁用态', async () => {
  const onChange = vi.fn();
  let disable!: () => void;
  function Host() {
    const [disabled, setDisabled] = useState(false);
    disable = () => setDisabled(true);
    return (
      <CategoryPicker
        categories={categories.filter((item) => item.id !== 10)}
        value={null}
        onChange={onChange}
        disabled={disabled}
      />
    );
  }
  const app = await mount(<Host />);
  try {
    const trigger = app.container.querySelector('button')!;
    await click(trigger);
    const input = document.querySelector<HTMLInputElement>('input')!;
    await key(input, 'ArrowDown');
    await key(document.activeElement!, 'ArrowDown');
    await key(document.activeElement!, 'ArrowRight');
    expect(rows()).toHaveLength(5);
    await key(document.activeElement!, 'ArrowRight');
    expect(document.activeElement?.textContent).toContain('云存储');
    await key(document.activeElement!, 'ArrowLeft');
    await key(document.activeElement!, 'ArrowLeft');
    expect(rows()).toHaveLength(3);
    await key(document.activeElement!, 'End');
    expect(document.activeElement?.textContent).toContain('开发');
    await key(document.activeElement!, 'Home');
    expect(document.activeElement?.textContent).toContain('未分类');
    await fill(input, '不存在');
    expect(rows()).toHaveLength(0);
    expect(document.body.textContent).toContain('没有匹配项');
    await key(input, 'Escape');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    await act(() => disable());
    await click(app.container.querySelector('button')!);
    expect(document.querySelector('[role="tree"]')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  } finally {
    await app.cleanup();
  }
});

it('共享弹窗内 Escape 仅关闭分类树并恢复焦点', async () => {
  const onClose = vi.fn();
  const app = await mount(
    <DialogPanel open title="编辑书签" onClose={onClose}>
      <CategoryTreeSelect
        categories={categories.filter((item) => item.id !== 10)}
        selected={{ kind: 'categoryId', id: 2 }}
        virtualItems={[{ id: 'uncategorized', label: '未分类', position: 'top' }]}
        label="选择分类"
        placeholder="搜索分类"
        onSelect={vi.fn()}
      />
    </DialogPanel>,
  );
  try {
    const trigger = document.querySelector<HTMLElement>('button[aria-label="选择分类"]')!;
    await click(trigger);
    await key(document.querySelector('input')!, 'Escape');
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
    expect(document.querySelector('[role="tree"]')).toBeNull();
  } finally {
    await app.cleanup();
  }
});

it('复制到分类复用同一树面板，保留内置常用快捷入口、当前分类禁选与继承私有提示', async () => {
  const onCopy = vi.fn();
  const bookmark = {
    id: 7,
    title: '对象存储文档',
    url: 'https://storage.example.com',
    categoryId: 2,
    categorySlug: 'storage',
    categoryName: '云存储',
    visibility: 'public',
    effectiveVisibility: 'private',
    tags: [],
  } as unknown as Bookmark;

  const app = await mount(
    <BookmarkCopyPicker bookmark={bookmark} categories={categories} onCopy={onCopy} />,
  );
  try {
    const trigger = app.container.querySelector<HTMLButtonElement>(
      '[aria-label="复制到分类：对象存储文档"]',
    )!;
    await click(trigger);

    const tree = document.querySelector<HTMLElement>('[role="tree"]')!;
    const noticeId = tree.getAttribute('aria-describedby');
    expect(noticeId).toBeTruthy();
    expect(document.getElementById(noticeId!)?.textContent).toContain('继承了私有权限');

    // 当前所在二级分类自动展开且禁用，点击不触发复制
    const currentRow = rows().find((row) => row.textContent?.includes('云存储'))!;
    expect(currentRow.getAttribute('aria-disabled')).toBe('true');
    expect(currentRow.textContent).toContain('当前');
    await click(currentRow);
    expect(onCopy).not.toHaveBeenCalled();

    // 快捷复制到内置「常用」
    await click(buttonWithText(document.body, '复制到「常用」'));
    expect(onCopy).toHaveBeenLastCalledWith(10);

    // 搜索并键盘选择「开发」分类直接回传数值 categoryId
    await click(trigger);
    const input = document.querySelector<HTMLInputElement>('input')!;
    await fill(input, '开发');
    await key(input, 'ArrowDown');
    await key(document.activeElement!, 'Enter');
    expect(onCopy).toHaveBeenLastCalledWith(4);
    expect(document.activeElement).toBe(trigger);
  } finally {
    await app.cleanup();
  }
});
