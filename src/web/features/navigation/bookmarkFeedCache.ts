import type { Bookmark, BootstrapFeedEntry } from '@shared/api/types';
import type { FeedScope } from '@shared/navigation';

export type BookmarkFeedQuery = FeedScope & {
  version?: number;
};

export type FeedState = {
  /** 不透明范围标识，仅用于判断状态是否归属当前查询范围，调用方不应依赖其格式。 */
  key: string;
  items: Bookmark[];
  nextCursor: string | null;
  loading: boolean;
  loadingMore: boolean;
  loaded: boolean;
  error: string | null;
};

export type FeedSnapshotInput = Omit<FeedState, 'key'>;

const MAX_SNAPSHOTS = 24;

function serializeQuery(query: BookmarkFeedQuery): string {
  const category = query.category?.trim() || '';
  const tag = query.tag?.trim() || '';
  const untagged = !tag && Boolean(query.untagged);
  const text = query.query?.trim() || '';
  const version = query.version ?? 0;
  const categoryOnly = Boolean(query.categoryOnly);
  return JSON.stringify([category, tag, untagged, text, version, categoryOnly]);
}

/**
 * 页面级书签流缓存与变更协调器：
 * 隐藏内部快照映射与键序列化细节，仅按结构化查询范围提供读取协调、
 * 冷启动批量注水、容量淘汰与命令面板近期书签汇总。
 */
export function createBookmarkFeedCache(maxSnapshots = MAX_SNAPSHOTS) {
  const capacity = Math.max(1, maxSnapshots);
  const listeners = new Set<(bookmark: Bookmark) => void>();
  const snapshotListeners = new Set<() => void>();
  const reads = new Set<Map<number, Bookmark>>();
  const snapshots = new Map<string, FeedState>();
  let contentVersion = 0;
  let snapshotVersion = 0;

  function notifySnapshots() {
    snapshotVersion += 1;
    for (const listener of snapshotListeners) listener();
  }

  function writeEntry(key: string, value: FeedState) {
    snapshots.delete(key);
    snapshots.set(key, value);
    while (snapshots.size > capacity) {
      snapshots.delete(snapshots.keys().next().value!);
    }
  }

  return {
    scopeId(query: BookmarkFeedQuery): string {
      return serializeQuery(query);
    },
    getSnapshotVersion() {
      return snapshotVersion;
    },
    subscribeSnapshots(listener: () => void) {
      snapshotListeners.add(listener);
      return () => {
        snapshotListeners.delete(listener);
      };
    },
    getSnapshot(query: BookmarkFeedQuery): FeedState | undefined {
      return snapshots.get(serializeQuery(query));
    },
    setSnapshot(query: BookmarkFeedQuery, value: FeedSnapshotInput) {
      const key = serializeQuery(query);
      writeEntry(key, {
        ...value,
        key,
        loading: false,
        loadingMore: false,
      });
      notifySnapshots();
    },
    deleteSnapshot(query: BookmarkFeedQuery) {
      if (snapshots.delete(serializeQuery(query))) notifySnapshots();
    },
    /** 批量注入冷启动预取分组快照，统一遵守容量淘汰上界并仅广播一次版本号变更。 */
    hydrateEntries(entries: readonly BootstrapFeedEntry[], version = 0) {
      if (!entries.length) return;
      for (const entry of entries) {
        const key = serializeQuery({
          category: entry.category,
          categoryOnly: entry.categoryOnly,
          tag: entry.tag,
          untagged: entry.untagged,
          query: entry.query,
          version,
        });
        writeEntry(key, {
          key,
          items: entry.page.items,
          nextCursor: entry.page.nextCursor,
          loading: false,
          loadingMore: false,
          loaded: true,
          error: null,
        });
      }
      notifySnapshots();
    },
    /** 汇总优先列表与近期已访问分组中的去重书签，供全局命令面板展示。 */
    collectRecentBookmarks(priorityItems: readonly Bookmark[] = []): Bookmark[] {
      const deduped = new Map<number, Bookmark>();
      for (const item of priorityItems) {
        deduped.set(item.id, item);
      }
      for (const snapshot of snapshots.values()) {
        for (const item of snapshot.items) {
          if (!deduped.has(item.id)) deduped.set(item.id, item);
        }
      }
      return [...deduped.values()];
    },
    invalidate(version: number) {
      if (contentVersion !== version) {
        snapshots.clear();
        notifySnapshots();
      }
      contentVersion = version;
    },
    subscribe(listener: (bookmark: Bookmark) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    apply(bookmark: Bookmark) {
      for (const patches of reads) patches.set(bookmark.id, bookmark);
      let touched = false;
      for (const [key, value] of snapshots) {
        if (!value.items.some((item) => item.id === bookmark.id)) continue;
        touched = true;
        snapshots.set(key, {
          ...value,
          items: value.items.map((item) => (item.id === bookmark.id ? bookmark : item)),
        });
      }
      if (touched) notifySnapshots();
      for (const listener of listeners) listener(bookmark);
    },
    beginRead(signal?: AbortSignal) {
      const patches = new Map<number, Bookmark>();
      const finish = () => {
        reads.delete(patches);
        patches.clear();
        signal?.removeEventListener('abort', finish);
      };
      if (!signal?.aborted) {
        reads.add(patches);
        signal?.addEventListener('abort', finish, { once: true });
      }
      return {
        reconcile: (items: Bookmark[]) => items.map((item) => patches.get(item.id) ?? item),
        finish,
      };
    },
  };
}

export type BookmarkFeedCache = ReturnType<typeof createBookmarkFeedCache>;
