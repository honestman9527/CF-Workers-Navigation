import { describe, expect, it } from 'vitest';

import { detectFormat } from '../../../src/worker/transfer/detect';
import { parseHtml } from '../../../src/worker/transfer/html';
import { parseJson } from '../../../src/worker/transfer/json';

const htmlFixture = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
    <DT><H3>开发工具</H3>
    <DL><p>
        <DT><A HREF="https://transfer-github.example.com" ADD_DATE="1700000000">GitHub</A>
        <DD>Where the world builds software
        <DT><H3>前端</H3>
        <DL><p>
            <DT><A HREF="https://transfer-react.example.com">React</A>
        </DL><p>
    </DL><p>
</DL><p>`;

describe('parseJson', () => {
  it('normalizes legacy bookmark fields and tags', () => {
    const data = parseJson(
      JSON.stringify({
        exportedAt: '2024-01-01T00:00:00.000Z',
        bookmarks: [{ title: 'N', url: 'n.example.com', tags: [' A ', 'a', 1] }],
      }),
    );
    expect(data.version).toBe(1);
    expect(data.bookmarks[0]).toMatchObject({
      title: 'N',
      url: 'https://n.example.com',
      tags: ['A'],
    });
  });

  it('defaults missing tags and title', () => {
    const data = parseJson(JSON.stringify({ bookmarks: [{ url: 'https://example.com' }] }));
    expect(data.bookmarks[0].title).toBe('未命名书签');
    expect(data.bookmarks[0].tags).toEqual([]);
  });

  it('filters unsafe bookmark URLs, strips unsafe icon URLs, and ignores invalid timestamps', () => {
    const data = parseJson(
      JSON.stringify({
        version: 2,
        bookmarks: [
          { title: 'Unsafe', url: 'javascript:alert(1)' },
          {
            title: 'Safe',
            url: 'https://safe-import.example.com',
            iconUrl: 'javascript:alert(2)',
            addedAt: '不是合法日期',
          },
        ],
      }),
    );
    expect(data.bookmarks).toHaveLength(1);
    expect(data.bookmarks[0]).toMatchObject({
      title: 'Safe',
      url: 'https://safe-import.example.com',
      iconUrl: null,
      addedAt: null,
    });
  });

  it('rejects old category-shaped backups', () => {
    expect(() =>
      parseJson(JSON.stringify({ categories: [{ name: 'Old', bookmarks: [] }] })),
    ).toThrow(/旧分类格式已不再支持/);
    expect(() => parseJson(JSON.stringify([{ name: 'Old', bookmarks: [] }]))).toThrow(
      /旧分类格式已不再支持/,
    );
  });

  it('reports malformed json in chinese', () => {
    expect(() => parseJson('{ not valid json')).toThrow(/JSON 格式有误/);
  });
});

describe('parseHtml', () => {
  it('keeps same-name folders distinct across parents and within the same parent', () => {
    const input = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
<DT><H3>First</H3>
<DL><p>
<DT><H3>Shared</H3>
<DL><p>
<DT><A HREF="https://first-shared.example.com">First shared</A>
</DL><p>
<DT><H3>Shared</H3>
<DL><p>
<DT><A HREF="https://first-shared-again.example.com">First shared again</A>
</DL><p>
</DL><p>
<DT><H3>Second</H3>
<DL><p>
<DT><H3>Shared</H3>
<DL><p>
<DT><A HREF="https://second-shared.example.com">Second shared</A>
</DL><p>
</DL><p>
</DL><p>`;
    const data = parseHtml(input);
    expect(data.categories).toEqual([
      { name: 'First', slug: 'first', parentSlug: null },
      { name: 'Shared', slug: 'shared', parentSlug: 'first' },
      { name: 'Shared', slug: 'shared-2', parentSlug: 'first' },
      { name: 'Second', slug: 'second', parentSlug: null },
      { name: 'Shared', slug: 'shared-3', parentSlug: 'second' },
    ]);
    expect(data.bookmarks.map((bookmark) => bookmark.categorySlug)).toEqual([
      'shared',
      'shared-2',
      'shared-3',
    ]);
    expect(parseHtml(input).categories).toEqual(data.categories);
  });

  it('reserves suffixes and keeps long or punctuation-only folder names usable', () => {
    const name = 'A'.repeat(80);
    const folders = ['Shared', 'Shared', 'Shared-2', name, name, '!!!'];
    const input = `<DL><p>\n${folders.map((folder, index) => `<DT><H3>${folder}</H3>\n<DL><p>\n<DT><A HREF="https://folder-${index}.example.com">Site</A>\n</DL><p>`).join('\n')}\n</DL><p>`;
    const data = parseHtml(input);
    const slugs = data.categories!.map((category) => category.slug!);
    expect(new Set(slugs).size).toBe(folders.length);
    expect(slugs.every((slug) => slug.length <= 64)).toBe(true);
    expect(slugs.slice(0, 3)).toEqual(['shared', 'shared-2', 'shared-2-2']);
    expect(slugs.at(-1)).toBe('folder');
    expect(data.bookmarks.map((bookmark) => bookmark.categorySlug)).toEqual(slugs);
  });

  it('maps nested folders to a category tree without tags', () => {
    const data = parseHtml(htmlFixture);
    expect(data.categories).toEqual([
      { name: '开发工具', slug: '开发工具', parentSlug: null },
      { name: '前端', slug: '前端', parentSlug: '开发工具' },
    ]);
    expect(data.bookmarks).toHaveLength(2);
    const github = data.bookmarks.find((bookmark) => bookmark.url.includes('github'));
    const react = data.bookmarks.find((bookmark) => bookmark.url.includes('react'));
    expect(github).toMatchObject({ categorySlug: '开发工具' });
    expect(github?.tags).toBeUndefined();
    expect(github?.description).toBe('Where the world builds software');
    expect(github?.addedAt).toBe(
      new Date(1700000000 * 1000).toISOString().slice(0, 19).replace('T', ' '),
    );
    expect(react).toMatchObject({ categorySlug: '前端' });
    expect(react?.tags).toBeUndefined();
  });

  it('treats a 未分类 folder as uncategorized', () => {
    const input = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
    <DT><H3>未分类</H3>
    <DL><p>
        <DT><A HREF="https://uncategorized.example.com">Loose</A>
    </DL><p>
</DL><p>`;
    const data = parseHtml(input);
    expect(data.categories).toBeUndefined();
    expect(data.bookmarks[0]).toMatchObject({ categorySlug: null });
    expect(data.bookmarks[0]?.tags).toBeUndefined();
  });

  it('filters unsafe bookmarklet URLs and accepts single-quoted attributes', () => {
    const data = parseHtml(`<!DOCTYPE NETSCAPE-Bookmark-file-1>
      <DL><p>
        <DT><A HREF="javascript:alert(1)">Bookmarklet</A>
        <DT><A HREF='https://single-quote.example.com' ICON='https://single-quote.example.com/i.png'>Single Quote</A>
      </DL><p>`);
    expect(data.bookmarks).toHaveLength(1);
    expect(data.bookmarks[0]).toMatchObject({
      title: 'Single Quote',
      url: 'https://single-quote.example.com',
      iconUrl: 'https://single-quote.example.com/i.png',
    });
  });
});

describe('detectFormat', () => {
  it('detects json and html', () => {
    expect(detectFormat('x.json', '{"version":1,"bookmarks":[]}')).toBe('json');
    expect(detectFormat('bookmarks.html', '<!DOCTYPE NETSCAPE-Bookmark-file-1>')).toBe('html');
  });

  it('throws for unrecognized content', () => {
    expect(() => detectFormat('file.txt', 'plain text')).toThrow(/无法识别|格式/);
  });
});
