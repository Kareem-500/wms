import type { Database as SqlJsDatabase } from 'sql.js';

export type SQLInputValue = null | number | bigint | string | Uint8Array;

let activeDb: SqlJsDatabase | null = null;
let onMutateCallback: (() => void) | null = null;

export function setBrowserSqliteDb(instance: SqlJsDatabase, onMutate?: () => void): void {
  activeDb = instance;
  onMutateCallback = onMutate || null;
}

export function getBrowserSqliteDb(): SqlJsDatabase | null {
  return activeDb;
}

function normalizeParams(params: unknown[]): Array<null | number | string | Uint8Array> {
  return params.map((p) => {
    if (p === undefined || p === null) return null;
    if (typeof p === 'bigint') return Number(p);
    if (typeof p === 'boolean') return p ? 1 : 0;
    if (typeof p === 'number' || typeof p === 'string' || p instanceof Uint8Array) return p;
    return String(p);
  });
}

export class DatabaseSync {
  constructor(_path: string) {
    // Path ignored in browser WASM mode; uses activeDb initialized by embeddedServer.
  }

  exec(sql: string): void {
    if (!activeDb) throw new Error('Browser SQLite database not initialized');
    activeDb.exec(sql);
    if (!/^\s*(PRAGMA|BEGIN|SELECT)\b/i.test(sql)) {
      onMutateCallback?.();
    }
  }

  prepare(sql: string) {
    return {
      get: (...params: unknown[]) => {
        if (!activeDb) throw new Error('Browser SQLite database not initialized');
        const stmt = activeDb.prepare(sql);
        try {
          const norm = normalizeParams(params);
          if (norm.length > 0) stmt.bind(norm);
          if (stmt.step()) {
            return stmt.getAsObject() as Record<string, unknown>;
          }
          return undefined;
        } finally {
          stmt.free();
        }
      },
      all: (...params: unknown[]) => {
        if (!activeDb) throw new Error('Browser SQLite database not initialized');
        const stmt = activeDb.prepare(sql);
        try {
          const norm = normalizeParams(params);
          if (norm.length > 0) stmt.bind(norm);
          const rows: Array<Record<string, unknown>> = [];
          while (stmt.step()) {
            rows.push(stmt.getAsObject() as Record<string, unknown>);
          }
          return rows;
        } finally {
          stmt.free();
        }
      },
      run: (...params: unknown[]) => {
        if (!activeDb) throw new Error('Browser SQLite database not initialized');
        const norm = normalizeParams(params);
        activeDb.run(sql, norm);
        onMutateCallback?.();
        return {
          changes: activeDb.getRowsModified(),
          lastInsertRowid: 0,
        };
      },
    };
  }
}
