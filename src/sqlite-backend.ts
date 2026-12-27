/**
 * SQLite access that prefers better-sqlite3 and can fall back to node:sqlite.
 */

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

export function openSqliteDatabase(dbPath: string): SqliteDatabase | null {
  const better = tryBetterSqlite(dbPath);
  if (better) return better;
  return tryNodeSqlite(dbPath);
}

function tryBetterSqlite(dbPath: string): SqliteDatabase | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const BetterSqlite = require('better-sqlite3');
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
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { DatabaseSync } = require('node:sqlite');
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
