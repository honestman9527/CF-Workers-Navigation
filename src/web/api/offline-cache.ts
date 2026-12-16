import type { PublicResponseCache } from '@shared/api/client';

const MAX_ENTRIES = 120;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
let databasePromise: Promise<IDBDatabase | null> | undefined;
let generation = 0;

type SavedResponse = { key: string; value: unknown; savedAt: number };

function openDatabase(): Promise<IDBDatabase | null> {
  if (databasePromise) return databasePromise;
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open('navigation-public-cache', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('responses', { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => resolve(null);
  });
  return databasePromise;
}

export const publicResponseCache: PublicResponseCache = {
  async read(key) {
    const database = await openDatabase();
    if (!database) return undefined;
    return new Promise((resolve, reject) => {
      const request = database
        .transaction('responses', 'readonly')
        .objectStore('responses')
        .get(key);
      request.onsuccess = () => {
        const record = request.result as SavedResponse | undefined;
        resolve(record && Date.now() - record.savedAt <= MAX_AGE_MS ? record.value : undefined);
      };
      request.onerror = () => reject(request.error);
    });
  },
  async write(key, value) {
    const current = generation;
    const database = await openDatabase();
    if (!database || generation !== current) return;
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('responses', 'readwrite');
      const store = transaction.objectStore('responses');
      store.put({ key, value, savedAt: Date.now() });
      const values = store.getAll();
      values.onsuccess = () => {
        const records = values.result as SavedResponse[];
        const newestFirst = records.sort((left, right) => right.savedAt - left.savedAt);
        let retainedBytes = 0;
        for (const [index, record] of newestFirst.entries()) {
          const bytes = new TextEncoder().encode(JSON.stringify(record.value)).byteLength;
          if (
            Date.now() - record.savedAt > MAX_AGE_MS ||
            index >= MAX_ENTRIES ||
            retainedBytes + bytes > MAX_BYTES
          ) {
            store.delete(record.key);
          } else {
            retainedBytes += bytes;
          }
        }
      };
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  },
  async clear() {
    generation += 1;
    const database = await openDatabase();
    if (!database) return;
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('responses', 'readwrite');
      transaction.objectStore('responses').clear();
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  },
};
