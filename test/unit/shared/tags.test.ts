import { describe, expect, it } from 'vitest';

import {
  dedupeTagNames,
  findTagMatch,
  isSameTag,
  normalizeTagSlug,
  resolveTagFilterSlug,
} from '@shared/tags';

describe('normalizeTagSlug', () => {
  it('规范化中英文、大小写、空白与标点，并保留 Unicode 字母数字', () => {
    expect(normalizeTagSlug('Node.js')).toBe('nodejs');
    expect(normalizeTagSlug('  Web   Dev  ')).toBe('web-dev');
    expect(normalizeTagSlug('C++')).toBe('c');
    expect(normalizeTagSlug('前端 开发')).toBe('前端-开发');
    expect(normalizeTagSlug('foo_bar-2')).toBe('foo_bar-2');
  });

  it('纯空白或不含字母数字的输入返回空字符串', () => {
    expect(normalizeTagSlug('')).toBe('');
    expect(normalizeTagSlug('   ')).toBe('');
    expect(normalizeTagSlug('---')).toBe('');
    expect(normalizeTagSlug('!@#$%')).toBe('');
  });
});

describe('isSameTag', () => {
  it('按跨端规范化标识判定等价标签', () => {
    expect(isSameTag('Node.js', 'nodejs')).toBe(true);
    expect(isSameTag('Web Dev', 'web-dev')).toBe(true);
    expect(isSameTag('C++', 'c')).toBe(true);
    expect(isSameTag('前端 开发', '前端-开发')).toBe(true);
    expect(isSameTag('Node.js', 'Deno')).toBe(false);
  });

  it('空值或无法规范化的输入不视为相等', () => {
    expect(isSameTag(undefined, 'nodejs')).toBe(false);
    expect(isSameTag('', '')).toBe(false);
    expect(isSameTag('---', '!!!')).toBe(false);
  });
});

describe('dedupeTagNames', () => {
  it('按规范化标识保序去重，保留首次出现的展示名并过滤无效标签', () => {
    expect(
      dedupeTagNames([' Node.js ', 'nodejs', 'Web Dev', 'web-dev', '---', '前端', '前端']),
    ).toEqual(['Node.js', 'Web Dev', '前端']);
  });

  it('支持长度裁剪与条数上限', () => {
    expect(dedupeTagNames(['  abcdef  ', 'ABCDEF'], { maxLength: 4 })).toEqual(['abcd']);
    expect(dedupeTagNames(['a', 'b', 'c'], { limit: 2 })).toEqual(['a', 'b']);
  });
});

describe('findTagMatch / resolveTagFilterSlug', () => {
  const knownTags = [
    { name: 'Node.js', slug: 'nodejs' },
    { name: 'Web Dev', slug: 'web-dev' },
  ];

  it('从已知标签集合中按规范化恒等式匹配并返回标准 slug', () => {
    expect(findTagMatch(knownTags, 'Node.js')).toEqual({ name: 'Node.js', slug: 'nodejs' });
    expect(findTagMatch(knownTags, 'WEB   DEV')).toEqual({ name: 'Web Dev', slug: 'web-dev' });
    expect(resolveTagFilterSlug('Web Dev', knownTags)).toBe('web-dev');
    expect(resolveTagFilterSlug('Node.js', knownTags)).toBe('nodejs');
  });

  it('已知标签集合为空或未命中时回退为规范化标识', () => {
    expect(findTagMatch(undefined, 'Node.js')).toBeUndefined();
    expect(resolveTagFilterSlug('Node.js', undefined)).toBe('nodejs');
    expect(resolveTagFilterSlug('Web Dev', [])).toBe('web-dev');
  });
});
