import { describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { tempDbPath } from '../helpers';

vi.mock('../../src/sqlite-backend', () => ({
  openSqliteDatabase: () => null,
}));

describe('SQLite fallback safety', () => {
  it('does not silently ignore an existing snapshots.db when SQLite cannot load', async () => {
    const { SnapshotStore } = await import('../../src/snapshot-store');
    const dbPath = tempDbPath();
    fs.writeFileSync(dbPath, 'sqlite-bytes');

    expect(() => new SnapshotStore(dbPath, 'auto')).toThrow(/Refusing to ignore/);
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  });
});
