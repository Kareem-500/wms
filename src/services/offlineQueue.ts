import { apiRequest } from './api';

export interface OfflineQueuedOp {
  idempotencyKey: string;
  path: string;
  method: string;
  body: Record<string, unknown>;
  label: string;
  createdAt: string;
}

const IDB_NAME = 'apt_erp_offline_queue';
const IDB_STORE = 'ops';
const LS_FALLBACK_KEY = 'apt_erp_offline_ops_v1';

let memoryOps: OfflineQueuedOp[] = [];
const listeners = new Set<(state: { count: number; online: boolean; ops: OfflineQueuedOp[] }) => void>();
let listenersAttached = false;
let flushing = false;

function isOnline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

function readFallback(): OfflineQueuedOp[] {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(LS_FALLBACK_KEY);
      if (raw) return JSON.parse(raw) as OfflineQueuedOp[];
    }
  } catch {
    // ignore storage errors
  }
  return [...memoryOps];
}

function writeFallback(ops: OfflineQueuedOp[]): void {
  memoryOps = [...ops];
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(ops));
    }
  } catch {
    // ignore
  }
}

function openQueueDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'idempotencyKey' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function getQueuedOps(): Promise<OfflineQueuedOp[]> {
  const db = await openQueueDb();
  if (!db) return readFallback();
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        const list = (Array.isArray(req.result) ? req.result : []) as OfflineQueuedOp[];
        list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        resolve(list);
      };
      req.onerror = () => resolve(readFallback());
    } catch {
      resolve(readFallback());
    }
  });
}

async function notifyListeners(): Promise<void> {
  const ops = await getQueuedOps();
  const state = { count: ops.length, online: isOnline(), ops };
  listeners.forEach((cb) => cb(state));
}

export async function enqueueOfflineOp(
  op: Omit<OfflineQueuedOp, 'createdAt'>
): Promise<OfflineQueuedOp[]> {
  const entry: OfflineQueuedOp = {
    ...op,
    createdAt: new Date().toISOString(),
  };
  const db = await openQueueDb();
  if (!db) {
    const next = [...readFallback().filter((x) => x.idempotencyKey !== entry.idempotencyKey), entry];
    writeFallback(next);
    await notifyListeners();
    return next;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(entry);
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        const next = [...readFallback().filter((x) => x.idempotencyKey !== entry.idempotencyKey), entry];
        writeFallback(next);
        resolve();
      };
    } catch {
      resolve();
    }
  });
  await notifyListeners();
  return getQueuedOps();
}

export async function removeQueuedOp(idempotencyKey: string): Promise<OfflineQueuedOp[]> {
  const db = await openQueueDb();
  if (!db) {
    const next = readFallback().filter((x) => x.idempotencyKey !== idempotencyKey);
    writeFallback(next);
    await notifyListeners();
    return next;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(idempotencyKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
  await notifyListeners();
  return getQueuedOps();
}

export async function flushOfflineQueue(): Promise<{ synced: number; failed: number; remaining: number }> {
  if (flushing || !isOnline()) {
    const ops = await getQueuedOps();
    return { synced: 0, failed: 0, remaining: ops.length };
  }
  flushing = true;
  let synced = 0;
  let failed = 0;
  try {
    const ops = await getQueuedOps();
    for (const op of ops) {
      try {
        await apiRequest(op.path, {
          method: op.method,
          body: { ...op.body, idempotencyKey: op.idempotencyKey },
        });
        await removeQueuedOp(op.idempotencyKey);
        synced += 1;
      } catch (err) {
        if (err instanceof TypeError) {
          // Network unreachable again — halt FIFO replay cleanly
          break;
        }
        // Keep or count server rejection; stop ordered replay if fatal network error
        failed += 1;
      }
    }
  } finally {
    flushing = false;
    await notifyListeners();
  }
  const left = await getQueuedOps();
  return { synced, failed, remaining: left.length };
}

export async function executeWithOfflineQueue<T>(
  path: string,
  options: {
    method?: string;
    body: Record<string, unknown>;
    label: string;
    idempotencyKey?: string;
  }
): Promise<{ queuedOffline: true; idempotencyKey: string } | ({ queuedOffline: false } & T)> {
  const method = options.method || 'POST';
  const idempotencyKey =
    options.idempotencyKey ||
    (typeof options.body.idempotencyKey === 'string' && options.body.idempotencyKey) ||
    `OFF-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const payload = { ...options.body, idempotencyKey };

  if (!isOnline()) {
    await enqueueOfflineOp({ idempotencyKey, path, method, body: payload, label: options.label });
    return { queuedOffline: true, idempotencyKey };
  }

  try {
    const res = await apiRequest<T>(path, { method, body: payload });
    return { queuedOffline: false, ...(res as Record<string, unknown>) } as { queuedOffline: false } & T;
  } catch (err) {
    if (!isOnline() || err instanceof TypeError) {
      await enqueueOfflineOp({ idempotencyKey, path, method, body: payload, label: options.label });
      return { queuedOffline: true, idempotencyKey };
    }
    throw err;
  }
}

export function subscribeOfflineQueue(
  cb: (state: { count: number; online: boolean; ops: OfflineQueuedOp[] }) => void
): () => void {
  listeners.add(cb);
  if (typeof window !== 'undefined' && !listenersAttached) {
    listenersAttached = true;
    window.addEventListener('online', () => {
      void notifyListeners();
      void flushOfflineQueue();
    });
    window.addEventListener('offline', () => {
      void notifyListeners();
    });
  }
  void notifyListeners();
  return () => {
    listeners.delete(cb);
  };
}
