/**
 * SQLite access that prefers better-sqlite3 and can fall back to node:sqlite.
 *
 * Load drivers through createRequire so both CommonJS and ESM builds can
 * resolve native modules. A bare `require()` is rewritten incorrectly in ESM.
 *
 * `__filename` is defined in the CJS build directly and in the ESM build via
 * tsup's shim (see tsup.config.ts `shims: true`). Resolving relative to the
 * built file — not `process.cwd()` — is what lets pnpm-style installs find
 * better-sqlite3 inside the package's own node_modules.
 */

import { createRequire } from 'module';

export interface SqliteStatement {
  run(...params: unknown[]): { changes: number };
  get(...params: unknown[]): any;
  all(...params: unknown[]): any[];
}

export type SqliteDriver = 'better-sqlite3' | 'node:sqlite';

export interface SqliteDatabase {
  readonly driver: SqliteDriver;
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  pragma(source: string): unknown;
  close(): void;
}

const runtimeRequire = createRequire(__filename);

export function openSqliteDatabase(dbPath: string): SqliteDatabase | null {
  const better = tryBetterSqlite(dbPath);
  if (better) return better;
  return tryNodeSqlite(dbPath);
}

function tryBetterSqlite(dbPath: string): SqliteDatabase | null {
  try {
    const BetterSqlite = runtimeRequire('better-sqlite3');
    const db = new BetterSqlite(dbPath);
    return {
      driver: 'better-sqlite3',
      exec: (sql) => db.exec(sql),
      prepare: (sql) => {
        const stmt = db.prepare(sql);
        return {
          run: (...params: unknown[]) => stmt.run(...params),
          get: (...params: unknown[]) => stmt.get(...params),
          all: (...params: unknown[]) => stmt.all(...params),
        };
      },
      pragma: (source) => db.pragma(source),
      close: () => db.close(),
    };
  } catch {
    return null;
  }
}

function tryNodeSqlite(dbPath: string): SqliteDatabase | null {
  try {
    const sqliteModule = 'node:sqlite';
    const { DatabaseSync } = runtimeRequire(sqliteModule);
    const db = new DatabaseSync(dbPath);
    return {
      driver: 'node:sqlite',
      exec: (sql) => db.exec(sql),
      prepare: (sql) => {
        const stmt = db.prepare(sql);
        return {
          run: (...params: unknown[]) => stmt.run(...params),
          get: (...params: unknown[]) => stmt.get(...params),
          all: (...params: unknown[]) => stmt.all(...params),
        };
      },
      pragma: (source) => db.exec(`PRAGMA ${source}`),
      close: () => db.close(),
    };
  } catch {
    return null;
  }
}
