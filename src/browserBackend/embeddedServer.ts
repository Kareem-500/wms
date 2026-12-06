import initSqlJs from 'sql.js';
import { ensureBrowserPolyfills } from './browserPolyfills';
import { executeRouters, type BrowserRouter } from './expressShim';
import { getBrowserSqliteDb, setBrowserSqliteDb } from './nodeSqliteShim';

const IDB_NAME = 'apt_erp_wms_browser_db';
const IDB_STORE = 'snapshots';
const IDB_KEY = 'apt_erp_sqlite_v1';

function readSnapshotFromIdb(): Promise<Uint8Array | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(IDB_STORE, 'readonly');
        const getReq = tx.objectStore(IDB_STORE).get(IDB_KEY);
        getReq.onsuccess = () => {
          resolve(getReq.result instanceof Uint8Array ? getReq.result : null);
        };
        getReq.onerror = () => resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function writeSnapshotToIdb(bytes: Uint8Array): void {
  if (typeof indexedDB === 'undefined') return;
  try {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(bytes, IDB_KEY);
    };
  } catch {
    // ignore persistence errors in private browsing
  }
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
function schedulePersist(): void {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const db = getBrowserSqliteDb();
    if (db) {
      writeSnapshotToIdb(db.export());
    }
  }, 150);
}

let bootPromise: Promise<BrowserRouter[]> | null = null;

async function ensureEmbeddedBackend(): Promise<BrowserRouter[]> {
  if (bootPromise) return bootPromise;

  bootPromise = (async () => {
    ensureBrowserPolyfills();

    const wasmUrl =
      typeof import.meta !== 'undefined' && import.meta.url && import.meta.url.includes('/assets/')
        ? new URL('../sql-wasm.wasm', import.meta.url).href
        : './sql-wasm.wasm';

    const SQL = await initSqlJs({
      locateFile: () => wasmUrl,
    });

    const savedBytes = await readSnapshotFromIdb();
    const sqlDb = savedBytes ? new SQL.Database(savedBytes) : new SQL.Database();
    setBrowserSqliteDb(sqlDb, schedulePersist);

    // Import server schema + routes AFTER SQLite shim is active
    const [dbMod, authMod, homeMod, opsMod, logMod] = await Promise.all([
      import('../server/db'),
      import('../server/routes/authRoutes'),
      import('../server/routes/homeAndSalesRoutes'),
      import('../server/routes/operationsAndWmsRoutes'),
      import('../server/routes/logisticsFinanceRoutes'),
    ]);

    dbMod.initSchemaAndSeed();
    schedulePersist();

    return [
      authMod.authRouter as unknown as BrowserRouter,
      homeMod.homeAndSalesRouter as unknown as BrowserRouter,
      opsMod.operationsAndWmsRouter as unknown as BrowserRouter,
      logMod.logisticsFinanceRouter as unknown as BrowserRouter,
    ];
  })();

  return bootPromise;
}

export async function dispatchEmbeddedRequest(
  method: string,
  pathWithQuery: string,
  headers: Record<string, string>,
  body: unknown
): Promise<{ status: number; data: unknown }> {
  const routers = await ensureEmbeddedBackend();
  return executeRouters(routers, method, pathWithQuery, headers, body);
}
