/**
 * Tiny key-value store on IndexedDB: everything stays on this device. Falls back to memory when
 * IndexedDB is not available (tests, very old browsers), so the app never crashes for lack of it.
 */
const DB_NAME = "tameio";
const STORE = "kv";

let dbPromise: Promise<IDBDatabase> | null = null;
const memory = new Map<string, unknown>();

const hasIdb = () => typeof indexedDB !== "undefined";

function open(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = fn(t.objectStore(STORE));
        t.oncomplete = () => resolve(req.result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      }),
  );
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  if (!hasIdb()) return structuredClone(memory.get(key)) as T | undefined;
  return (await tx("readonly", (s) => s.get(key))) as T | undefined;
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  if (!hasIdb()) {
    memory.set(key, structuredClone(value));
    return;
  }
  await tx("readwrite", (s) => s.put(value, key));
}

export async function kvDelete(key: string): Promise<void> {
  if (!hasIdb()) {
    memory.delete(key);
    return;
  }
  await tx("readwrite", (s) => s.delete(key));
}

export async function kvKeys(): Promise<string[]> {
  if (!hasIdb()) return [...memory.keys()];
  return ((await tx("readonly", (s) => s.getAllKeys())) as IDBValidKey[]).map(String);
}

/** Test helper: forget everything kept in memory. */
export function resetMemoryStore() {
  memory.clear();
}

/** Ask the browser not to evict this app's storage when space runs low. */
export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === "undefined" || !navigator.storage?.persist) return false;
  if (await navigator.storage.persisted()) return true;
  return navigator.storage.persist();
}
