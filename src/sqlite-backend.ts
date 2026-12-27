/**
 * SQLite access that prefers better-sqlite3 and can fall back to node:sqlite.
 *
 * Load drivers through createRequire so both CommonJS and ESM builds can
 * resolve native modules. A bare `require()` is rewritten incorrectly in ESM.
 */

import { createRequire } from 'module';
import * as path from 'path';

export interface SqliteStatement {
  run(...params: unknown[]): { changes: number };
  get(...params: unknown[]): any;
  all(...params: unknown[]): any[];
}

export interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  pragma(source: string): unknown;
  close(): void;
}

const runtimeRequire = createRequire(
  typeof __filename !== 'undefined' ? __filename : path.join(process.cwd(), 'package.json')
);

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
