import initSqlJs from 'sql.js';
import { ensureBrowserPolyfills } from './browserPolyfills';
import { executeRouters, type BrowserRouter } from './expressShim';
import { getBrowserSqliteDb, setBrowserSqliteDb } from './nodeSqliteShim';

const IDB_NAME = 'apt_erp_wms_browser_db';
const IDB_STORE = 'snapshots';
const IDB_KEY = 'apt_erp_sqlite_v1';
const IDB_COOKIE_KEY = 'apt_erp_session_cookie_v1';

function readIdbValue<T>(key: string): Promise<T | null> {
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
        const getReq = tx.objectStore(IDB_STORE).get(key);
        getReq.onsuccess = () => resolve((getReq.result as T) ?? null);
        getReq.onerror = () => resolve(null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function writeIdbValue(key: string, value: unknown): void {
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
      if (value === null || value === undefined) {
        tx.objectStore(IDB_STORE).delete(key);
      } else {
        tx.objectStore(IDB_STORE).put(value, key);
      }
    };
  } catch {
    // ignore persistence errors in private browsing
  }
}

let embeddedSessionCookie: string | null = null;
let cookieLoaded = false;

async function getEmbeddedCookie(): Promise<string | null> {
  if (!cookieLoaded) {
    const val = await readIdbValue<string>(IDB_COOKIE_KEY);
    embeddedSessionCookie = typeof val === 'string' && val.length > 0 ? val : null;
    cookieLoaded = true;
  }
  return embeddedSessionCookie;
}

function handleEmbeddedSetCookie(setCookieHeader?: string): void {
  if (!setCookieHeader) return;
  if (setCookieHeader.includes('Max-Age=0')) {
    embeddedSessionCookie = null;
    cookieLoaded = true;
    writeIdbValue(IDB_COOKIE_KEY, null);
    return;
  }
  const match = setCookieHeader.match(/apt_session=([^;]+)/);
  if (match && match[1]) {
    embeddedSessionCookie = `apt_session=${match[1]}`;
    cookieLoaded = true;
    writeIdbValue(IDB_COOKIE_KEY, embeddedSessionCookie);
  }
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
function schedulePersist(): void {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    const db = getBrowserSqliteDb();
    if (db) {
      writeIdbValue(IDB_KEY, db.export());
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

    const savedBytes = await readIdbValue<Uint8Array>(IDB_KEY);
    const sqlDb = savedBytes instanceof Uint8Array ? new SQL.Database(savedBytes) : new SQL.Database();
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
  const cookie = await getEmbeddedCookie();
  const mergedHeaders = cookie && !headers['cookie'] && !headers['Cookie']
    ? { ...headers, cookie }
    : headers;
  const res = await executeRouters(routers, method, pathWithQuery, mergedHeaders, body);
  handleEmbeddedSetCookie(res.headers['set-cookie']);
  return { status: res.status, data: res.data };
}
