import type { ImportDbSnapshot } from '../../../src/worker/transfer/plan';
import type { TransferData } from '../../../src/worker/transfer/types';

import { describe, expect, it } from 'vitest';

import { ServiceError } from '../../../src/worker/services/errors';
import {
  needsExistingCommonEmptyCheck,
  planTransferImport,
} from '../../../src/worker/transfer/plan';

function emptySnapshot(overrides: Partial<ImportDbSnapshot> = {}): ImportDbSnapshot {
  return {
    categories: [
      {
        id: 1,
        slug: 'common',
        parentId: null,
        visibility: 'public',
        sortOrder: 0,
        systemKey: 'common',
      },
    ],
    existingCommonIsEmpty: true,
    matchedBookmarks: [],
    bookmarkMaxOrders: [],
    ...overrides,
  };
}

function makeData(overrides: Partial<TransferData> = {}): TransferData {
  return {
    version: 2,
    sourceFormat: 'json',
    exportedAt: '2026-01-01T00:00:00.000Z',
    categories: [],
    bookmarks: [],
    ...overrides,
  };
}

describe('planTransferImport (zero-I/O pure planner)', () => {
  describe('validation and cycle detection', () => {
    it('rejects self-cycles, mutual cycles, and cycles masked by existing categories', () => {
      expect(() =>
        planTransferImport(
          emptySnapshot(),
          makeData({
            categories: [{ name: 'Loop', slug: 'loop', parentSlug: 'loop', visibility: 'public' }],
          }),
          'skip',
        ),
      ).toThrowError(ServiceError);

      expect(() =>
        planTransferImport(
          emptySnapshot(),
          makeData({
            categories: [
              { name: 'A', slug: 'a', parentSlug: 'b', visibility: 'public' },
              { name: 'B', slug: 'b', parentSlug: 'c', visibility: 'public' },
              { name: 'C', slug: 'c', parentSlug: 'a', visibility: 'public' },
            ],
          }),
          'skip',
        ),
      ).toThrow(/不能形成循环/);

      // 即使目标库中已存在根分类 a，备份自身包含 a -> b -> a 仍须被拦截
      const snapshotWithRootA = emptySnapshot({
        categories: [
          ...emptySnapshot().categories,
          {
            id: 10,
            slug: 'a',
            parentId: null,
            visibility: 'public',
            sortOrder: 1,
            systemKey: null,
          },
        ],
      });
      expect(() =>
        planTransferImport(
          snapshotWithRootA,
          makeData({
            categories: [
              { name: 'A', slug: 'a', parentSlug: 'b', visibility: 'public' },
              { name: 'B', slug: 'b', parentSlug: 'a', visibility: 'public' },
            ],
          }),
          'skip',
        ),
      ).toThrow(/不能形成循环/);
    });

    it('rejects missing parent or bookmark category references in v2 backups', () => {
      expect(() =>
        planTransferImport(
          emptySnapshot(),
          makeData({
            categories: [
              { name: 'Orphan', slug: 'orphan', parentSlug: 'missing', visibility: 'public' },
            ],
          }),
          'skip',
        ),
      ).toThrow(/不存在的父分类/);

      expect(() =>
        planTransferImport(
          emptySnapshot(),
          makeData({
            bookmarks: [
              {
                title: 'Lost',
                url: 'https://lost.example.com',
                categorySlug: 'missing',
                visibility: 'public',
              },
            ],
          }),
          'skip',
        ),
      ).toThrow(/不存在的分类/);
    });
  });

  describe('deep hierarchy flattening and privacy solidification', () => {
    it('flattens 3+ level categories to root and solidifies privacy when intermediate ancestor was private', () => {
      const plan = planTransferImport(
        emptySnapshot(),
        makeData({
          categories: [
            { name: 'Public Root', slug: 'pub-root', parentSlug: null, visibility: 'public' },
            {
              name: 'Private Mid',
              slug: 'priv-mid',
              parentSlug: 'pub-root',
              visibility: 'private',
            },
            {
              name: 'Deep Child',
              slug: 'deep-child',
              parentSlug: 'priv-mid',
              visibility: 'public',
            },
            {
              name: 'Deeper Leaf',
              slug: 'deeper-leaf',
              parentSlug: 'deep-child',
              visibility: 'public',
            },
            { name: 'Private Root', slug: 'priv-root', parentSlug: null, visibility: 'private' },
            { name: 'Pub Mid', slug: 'pub-mid', parentSlug: 'priv-root', visibility: 'public' },
            { name: 'Pub Deep', slug: 'pub-deep', parentSlug: 'pub-mid', visibility: 'public' },
          ],
          bookmarks: [
            {
              title: 'In Deeper Leaf',
              url: 'https://deeper.example.com',
              categorySlug: 'deeper-leaf',
              visibility: 'public',
            },
          ],
        }),
        'skip',
      );

      expect(plan.summary.categoriesFlattened).toBe(3);
      const created = plan.categoryWaves.flat();
      // Wave 0 应仅包含根分类（先于依赖它们的二级与拍平分类）
      expect(plan.categoryWaves).toHaveLength(2);
      expect(plan.categoryWaves[0].every((item) => item.parentRef === null)).toBe(true);

      const deepChild = created.find((item) => item.slug === 'deep-child');
      const deeperLeaf = created.find((item) => item.slug === 'deeper-leaf');
      const pubDeep = created.find((item) => item.slug === 'pub-deep');
      expect(deepChild).toMatchObject({
        parentRef: { kind: 'new', slug: 'pub-root' },
        visibility: 'private',
      });
      expect(deeperLeaf).toMatchObject({
        parentRef: { kind: 'new', slug: 'pub-root' },
        visibility: 'private',
      });
      // 目标根 priv-root 本身已是私有，无需覆写 pub-deep 自身显式 public
      expect(pubDeep).toMatchObject({
        parentRef: { kind: 'new', slug: 'priv-root' },
        visibility: 'public',
      });
      // deeper-leaf 已经固化为 private，故书签自身仍可保持显式 public 而不泄露
      expect(plan.bookmarkInserts[0]).toMatchObject({
        categoryRef: { kind: 'new', slug: 'deeper-leaf' },
        visibility: 'public',
      });
    });

    it('solidifies privacy when merging private backup content into an existing public category', () => {
      const snapshot = emptySnapshot({
        categories: [
          ...emptySnapshot().categories,
          {
            id: 20,
            slug: 'shared-root',
            parentId: null,
            visibility: 'public',
            sortOrder: 1,
            systemKey: null,
          },
        ],
      });
      const plan = planTransferImport(
        snapshot,
        makeData({
          categories: [
            { name: 'Shared Root', slug: 'shared-root', parentSlug: null, visibility: 'private' },
            { name: 'Sub', slug: 'sub', parentSlug: 'shared-root', visibility: 'public' },
          ],
          bookmarks: [
            {
              title: 'Direct in Private Root',
              url: 'https://direct-private.example.com',
              categorySlug: 'shared-root',
              visibility: 'public',
            },
            {
              title: 'In Sub',
              url: 'https://in-sub.example.com',
              categorySlug: 'sub',
              visibility: 'public',
            },
          ],
        }),
        'skip',
      );

      const sub = plan.categoryWaves.flat().find((item) => item.slug === 'sub');
      expect(sub).toMatchObject({
        parentRef: { kind: 'existing', id: 20 },
        visibility: 'private',
      });
      expect(plan.bookmarkInserts[0]).toMatchObject({
        title: 'Direct in Private Root',
        categoryRef: { kind: 'existing', id: 20 },
        visibility: 'private',
      });
      expect(plan.bookmarkInserts[1]).toMatchObject({
        title: 'In Sub',
        categoryRef: { kind: 'new', slug: 'sub' },
        visibility: 'public',
      });
    });
  });

  describe('built-in common category handling', () => {
    const privateCommonBackup = makeData({
      categories: [
        {
          name: '我的常用',
          slug: 'my-common',
          parentSlug: null,
          visibility: 'private',
          systemKey: 'common',
        },
        {
          name: '私密子栏',
          slug: 'secret-sub',
          parentSlug: 'my-common',
          visibility: 'public',
        },
      ],
      bookmarks: [
        {
          title: 'Direct Common',
          url: 'https://common-direct.example.com',
          categorySlug: 'my-common',
          visibility: 'public',
        },
        {
          title: 'Child Common',
          url: 'https://common-child.example.com',
          categorySlug: 'secret-sub',
          visibility: 'public',
        },
      ],
    });

    it('promotes empty public built-in common to private and maps renamed slugs via systemKey', () => {
      const snapshot = emptySnapshot({ existingCommonIsEmpty: true });
      expect(needsExistingCommonEmptyCheck(privateCommonBackup, snapshot.categories)).toMatchObject(
        { id: 1 },
      );

      const plan = planTransferImport(snapshot, privateCommonBackup, 'skip');
      expect(plan.promoteCommonToPrivateId).toBe(1);
      // 不会再创建第二个 common 分类，仅创建 secret-sub 并挂到 existing id=1 下
      expect(plan.categoryWaves.flat()).toEqual([
        expect.objectContaining({
          slug: 'secret-sub',
          parentRef: { kind: 'existing', id: 1 },
          visibility: 'public',
        }),
      ]);
      // 因 common 已升级为 private，直属书签保持显式 public 仍受继承保护
      expect(plan.bookmarkInserts[0]).toMatchObject({
        categoryRef: { kind: 'existing', id: 1 },
        visibility: 'public',
      });
    });

    it('keeps non-empty public built-in common public while solidifying merged children and bookmarks', () => {
      const snapshot = emptySnapshot({ existingCommonIsEmpty: false });
      const plan = planTransferImport(snapshot, privateCommonBackup, 'skip');

      expect(plan.promoteCommonToPrivateId).toBeNull();
      expect(plan.categoryWaves.flat()).toEqual([
        expect.objectContaining({
          slug: 'secret-sub',
          parentRef: { kind: 'existing', id: 1 },
          visibility: 'private',
        }),
      ]);
      expect(plan.bookmarkInserts[0]).toMatchObject({
        title: 'Direct Common',
        categoryRef: { kind: 'existing', id: 1 },
        visibility: 'private',
      });
      // secret-sub 已被固化为 private，故其下书签保持显式 public
      expect(plan.bookmarkInserts[1]).toMatchObject({
        title: 'Child Common',
        categoryRef: { kind: 'new', slug: 'secret-sub' },
        visibility: 'public',
      });
    });
  });

  describe('trash multiset matching', () => {
    it.each([
      { strategy: 'skip' as const, legacyFirst: true },
      { strategy: 'skip' as const, legacyFirst: false },
      { strategy: 'create' as const, legacyFirst: true },
      { strategy: 'create' as const, legacyFirst: false },
      { strategy: 'update' as const, legacyFirst: true },
      { strategy: 'update' as const, legacyFirst: false },
    ])(
      'reserves exact deleted identities before legacy matches ($strategy, legacyFirst=$legacyFirst)',
      ({ strategy, legacyFirst }) => {
        const snapshot = emptySnapshot({
          matchedBookmarks: [
            {
              id: 101,
              categoryId: null,
              urlNormalized: 'https://trash.example.com/',
              url: 'https://trash.example.com/',
              addedAt: '2024-01-01 00:00:00',
              deletedAt: '2024-01-02 00:00:00',
              visibility: 'public',
            },
            {
              id: 102,
              categoryId: null,
              urlNormalized: 'https://trash.example.com/',
              url: 'https://trash.example.com/',
              addedAt: '2024-01-01 12:00:00',
              deletedAt: '2024-01-02 00:00:00',
              visibility: 'public',
            },
          ],
        });
        const items = [
          {
            title: 'Legacy match',
            url: 'https://trash.example.com',
            deletedAt: '2024-01-02T00:00:00.000Z',
            tags: [],
          },
          {
            title: 'Exact match',
            url: 'https://trash.example.com',
            addedAt: '2024-01-01T00:00:00.000Z',
            deletedAt: '2024-01-02T00:00:00.000Z',
            tags: [],
          },
          {
            title: 'Brand new third trash copy',
            url: 'https://trash.example.com',
            deletedAt: '2024-01-02T00:00:00.000Z',
            tags: [],
          },
        ];
        const bookmarks = legacyFirst ? items : [items[1], items[0], items[2]];
        const plan = planTransferImport(snapshot, makeData({ bookmarks }), strategy);

        expect(plan.summary.bookmarksCreated).toBe(1);
        expect(plan.bookmarkInserts[0].title).toBe('Brand new third trash copy');
        if (strategy === 'update') {
          expect(plan.summary.bookmarksUpdated).toBe(2);
          expect(plan.summary.bookmarksSkipped).toBe(0);
          const exactUpdate = plan.bookmarkUpdates.find((item) => item.title === 'Exact match');
          const legacyUpdate = plan.bookmarkUpdates.find((item) => item.title === 'Legacy match');
          expect(exactUpdate?.id).toBe(101);
          expect(legacyUpdate?.id).toBe(102);
        } else {
          expect(plan.summary.bookmarksUpdated).toBe(0);
          expect(plan.summary.bookmarksSkipped).toBe(2);
        }
      },
    );
  });

  describe('legacy isPinned synthesis', () => {
    it('synthesizes private-protected copies into common only when backup lacks system common', () => {
      const plan = planTransferImport(
        emptySnapshot(),
        makeData({
          categories: [{ name: 'Secret', slug: 'secret', parentSlug: null, visibility: 'private' }],
          bookmarks: [
            {
              title: 'Pinned Secret',
              url: 'https://pinned-secret.example.com',
              categorySlug: 'secret',
              visibility: 'public',
              isPinned: true,
            },
            {
              title: 'Pinned Archived',
              url: 'https://pinned-archived.example.com',
              categorySlug: 'secret',
              visibility: 'public',
              isPinned: true,
              archivedAt: '2026-01-02 00:00:00',
            },
            {
              title: 'Already In Common',
              url: 'https://already-common.example.com',
              categorySlug: 'common',
              visibility: 'public',
              isPinned: true,
            },
          ],
        }),
        'skip',
      );

      expect(plan.summary.bookmarksCreated).toBe(4);
      const synthesized = plan.bookmarkInserts.find(
        (item) =>
          item.url === 'https://pinned-secret.example.com' &&
          item.categoryRef?.kind === 'existing' &&
          item.categoryRef.id === 1,
      );
      expect(synthesized).toMatchObject({
        title: 'Pinned Secret',
        visibility: 'private',
      });
    });

    it('does not synthesize copies when backup already carries systemKey=common', () => {
      const plan = planTransferImport(
        emptySnapshot(),
        makeData({
          categories: [
            { name: '常用', slug: 'common', systemKey: 'common', visibility: 'public' },
            { name: 'Work', slug: 'work', visibility: 'public' },
          ],
          bookmarks: [
            {
              title: 'Pinned Work',
              url: 'https://pinned-work.example.com',
              categorySlug: 'work',
              visibility: 'public',
              isPinned: true,
            },
          ],
        }),
        'skip',
      );
      expect(plan.summary.bookmarksCreated).toBe(1);
    });
  });

  describe('conflict strategies, omitted visibility updates, and sortOrder allocation', () => {
    it('solidifies omitted visibility on update when record loses private protection, and preserves when still protected', () => {
      const snapshot = emptySnapshot({
        categories: [
          ...emptySnapshot().categories,
          {
            id: 30,
            slug: 'priv-cat',
            parentId: null,
            visibility: 'private',
            sortOrder: 1,
            systemKey: null,
          },
        ],
        matchedBookmarks: [
          {
            id: 501,
            categoryId: 30,
            urlNormalized: 'https://stay-priv.example.com/',
            url: 'https://stay-priv.example.com/',
            addedAt: '2026-01-01 00:00:00',
            deletedAt: null,
            visibility: 'public',
          },
          {
            id: 502,
            categoryId: null,
            urlNormalized: 'https://lose-priv.example.com/',
            url: 'https://lose-priv.example.com/',
            addedAt: '2026-01-01 00:00:00',
            deletedAt: null,
            visibility: 'public',
            effectiveVisibility: 'private',
          },
        ],
      });

      const plan = planTransferImport(
        snapshot,
        makeData({
          version: 1,
          bookmarks: [
            {
              title: 'Stay Private',
              url: 'https://stay-priv.example.com',
              categorySlug: 'priv-cat',
            },
            {
              title: 'Lost Protection',
              url: 'https://lose-priv.example.com',
            },
          ],
        }),
        'update',
      );

      expect(plan.summary.bookmarksUpdated).toBe(2);
      expect(plan.bookmarkUpdates.find((item) => item.id === 501)?.visibility).toBe('public');
      expect(plan.bookmarkUpdates.find((item) => item.id === 502)?.visibility).toBe('private');
    });

    it('allocates explicit sortOrder for empty categories and appends after maxOrder for populated ones', () => {
      const snapshot = emptySnapshot({
        bookmarkMaxOrders: [{ categoryId: 1, maxOrder: 9 }],
      });
      const plan = planTransferImport(
        snapshot,
        makeData({
          categories: [{ name: 'Fresh', slug: 'fresh', visibility: 'public' }],
          bookmarks: [
            {
              title: 'Populated 1',
              url: 'https://pop-1.example.com',
              categorySlug: 'common',
              sortOrder: 0,
              visibility: 'public',
            },
            {
              title: 'Populated 2',
              url: 'https://pop-2.example.com',
              categorySlug: 'common',
              sortOrder: 1,
              visibility: 'public',
            },
            {
              title: 'Fresh Explicit',
              url: 'https://fresh-1.example.com',
              categorySlug: 'fresh',
              sortOrder: 5,
              visibility: 'public',
            },
            {
              title: 'Fresh Next',
              url: 'https://fresh-2.example.com',
              categorySlug: 'fresh',
              visibility: 'public',
            },
            // 同备份内重复 URL 应跳过
            {
              title: 'Fresh Dup',
              url: 'https://fresh-1.example.com/#ignored-hash',
              categorySlug: 'fresh',
              visibility: 'public',
            },
          ],
        }),
        'skip',
      );

      expect(plan.summary).toMatchObject({
        bookmarksCreated: 4,
        bookmarksSkipped: 1,
        bookmarksUpdated: 0,
      });
      expect(plan.bookmarkInserts.map((item) => [item.title, item.sortOrder])).toEqual([
        ['Populated 1', 10],
        ['Populated 2', 11],
        ['Fresh Explicit', 5],
        ['Fresh Next', 6],
      ]);
    });

    it('preserves HTML update semantics with undefined tags', () => {
      const snapshot = emptySnapshot({
        matchedBookmarks: [
          {
            id: 601,
            categoryId: null,
            urlNormalized: 'https://html-only.example.com/',
            url: 'https://html-only.example.com/',
            addedAt: '2026-01-01 00:00:00',
            deletedAt: null,
            visibility: 'private',
          },
        ],
      });
      const plan = planTransferImport(
        snapshot,
        makeData({
          version: 1,
          sourceFormat: 'html',
          bookmarks: [{ title: 'Renamed HTML', url: 'https://html-only.example.com' }],
        }),
        'update',
      );

      expect(plan.bookmarkUpdates).toEqual([
        expect.objectContaining({
          id: 601,
          isHtmlImport: true,
          title: 'Renamed HTML',
          visibility: 'private',
          tags: undefined,
        }),
      ]);
    });
  });
});
