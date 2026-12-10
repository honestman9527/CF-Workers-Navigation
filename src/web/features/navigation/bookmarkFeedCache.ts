import type { Bookmark } from '@shared/api/types';

export type FeedState = {
  key: string;
  items: Bookmark[];
  nextCursor: string | null;
  loading: boolean;
  loadingMore: boolean;
  loaded: boolean;
  error: string | null;
};

/** Page-owned change propagation. Patches live only as long as an older read needs them. */
export function createBookmarkFeedCache() {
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

  return {
    snapshots,
    getSnapshotVersion() {
      return snapshotVersion;
    },
    subscribeSnapshots(listener: () => void) {
      snapshotListeners.add(listener);
      return () => {
        snapshotListeners.delete(listener);
      };
    },
    setSnapshot(key: string, value: FeedState) {
      snapshots.delete(key);
      snapshots.set(key, value);
      while (snapshots.size > 24) snapshots.delete(snapshots.keys().next().value!);
      notifySnapshots();
    },
    deleteSnapshot(key: string) {
      if (snapshots.delete(key)) notifySnapshots();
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
