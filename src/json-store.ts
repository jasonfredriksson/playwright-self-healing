/**
 * JSON snapshot store used when SQLite cannot be loaded.
 *
 * Parallel Playwright workers coordinate through an exclusive lock directory.
 * Existing SQLite databases are left untouched; this backend writes
 * `snapshots.json` beside the configured db path.
 */

import * as fs from 'fs';
import * as path from 'path';
import { ElementSnapshot } from './types';

interface HealingLogRow {
  test_file: string;
  test_name: string;
  original_selector: string;
  healed_selector: string | null;
  confidence: number;
  needs_review: number;
  healed: number;
  explanation: string;
  score_breakdown: string;
  created_at: string;
}

interface JsonStoreData {
  snapshots: Record<string, ElementSnapshot>;
  healingLog: HealingLogRow[];
  runHeals: Record<string, number>;
}

export class JsonSnapshotBackend {
  private filePath: string;
  private lockDir: string;

  constructor(dbPath: string) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    this.filePath = dbPath.replace(/\.db$/i, '') + '.json';
    this.lockDir = this.filePath + '.lock';
    this.withLock(() => {
      if (!fs.existsSync(this.filePath)) {
        this.write({ snapshots: {}, healingLog: [], runHeals: {} });
      }
    });
  }

  upsertSnapshot(snapshot: ElementSnapshot): void {
    this.withLock(() => {
      const data = this.read();
      data.snapshots[snapshot.snapshotKey] = snapshot;
      this.write(data);
    });
  }

  getSnapshot(key: string): ElementSnapshot | null {
    return this.withLock(() => this.read().snapshots[key] || null);
  }

  getSnapshotsForTest(testFile: string, testName: string): ElementSnapshot[] {
    return this.withLock(() =>
      Object.values(this.read().snapshots).filter(
        (snapshot) => snapshot.testFile === testFile && snapshot.testName === testName
      )
    );
  }

  logHealingEvent(row: HealingLogRow): void {
    this.withLock(() => {
      const data = this.read();
      data.healingLog.unshift(row);
      this.write(data);
    });
  }

  getHealingLog(testFile?: string, testName?: string): HealingLogRow[] {
    return this.withLock(() => {
      const rows = this.read().healingLog;
      if (testFile && testName) {
        return rows.filter((row) => row.test_file === testFile && row.test_name === testName);
      }
      if (testFile) {
        return rows.filter((row) => row.test_file === testFile);
      }
      return rows;
    });
  }

  getHealingStats(): {
    totalHeals: number;
    successfulHeals: number;
    reviewNeeded: number;
    failedHeals: number;
    averageConfidence: number;
  } {
    return this.withLock(() => summarize(this.read().healingLog));
  }

  clearSnapshotsForTest(testFile: string, testName: string): void {
    this.withLock(() => {
      const data = this.read();
      for (const [key, snapshot] of Object.entries(data.snapshots)) {
        if (snapshot.testFile === testFile && snapshot.testName === testName) {
          delete data.snapshots[key];
        }
      }
      this.write(data);
    });
  }

  pruneOldSnapshots(daysOld: number): number {
    return this.withLock(() => {
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - daysOld);
      const data = this.read();
      let removed = 0;
      for (const [key, snapshot] of Object.entries(data.snapshots)) {
        if (snapshot.capturedAt < cutoff.toISOString()) {
          delete data.snapshots[key];
          removed++;
        }
      }
      this.write(data);
      return removed;
    });
  }

  pruneHealingLog(limit: number): number {
    return this.withLock(() => {
      const data = this.read();
      if (data.healingLog.length <= limit) return 0;
      const removed = data.healingLog.length - limit;
      data.healingLog = data.healingLog.slice(0, limit);
      this.write(data);
      return removed;
    });
  }

  incrementRunHeals(runId: string): number {
    return this.withLock(() => {
      const data = this.read();
      data.runHeals[runId] = (data.runHeals[runId] || 0) + 1;
      this.write(data);
      return data.runHeals[runId];
    });
  }

  getRunHeals(runId: string): number {
    return this.withLock(() => this.read().runHeals[runId] || 0);
  }

  resetRunHeals(runId: string): void {
    this.withLock(() => {
      const data = this.read();
      delete data.runHeals[runId];
      this.write(data);
    });
  }

  close(): void {
    // File store holds no persistent handle.
  }

  private read(): JsonStoreData {
    try {
      return JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as JsonStoreData;
    } catch {
      return { snapshots: {}, healingLog: [], runHeals: {} };
    }
  }

  private write(data: JsonStoreData): void {
    const tmp = `${this.filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    replaceFile(tmp, this.filePath);
  }

  private withLock<T>(fn: () => T): T {
    const started = Date.now();
    while (true) {
      try {
        fs.mkdirSync(this.lockDir);
        fs.writeFileSync(path.join(this.lockDir, 'owner'), `${process.pid}\n${Date.now()}`);
        break;
      } catch (error: any) {
        if (error?.code !== 'EEXIST') throw error;
        if (isStaleLock(this.lockDir)) {
          try {
            fs.rmSync(this.lockDir, { recursive: true, force: true });
          } catch {
            // Another worker may already be recovering the lock.
          }
          continue;
        }
        if (Date.now() - started > 5000) {
          throw new Error(`[Self-Healing] Timed out waiting for JSON snapshot lock at ${this.lockDir}`);
        }
        sleep(20);
      }
    }

    try {
      return fn();
    } finally {
      try {
        fs.rmSync(this.lockDir, { recursive: true, force: true });
      } catch {
        // Lock cleanup should not hide the original result.
      }
    }
  }
}

function replaceFile(from: string, to: string): void {
  try {
    fs.renameSync(from, to);
  } catch {
    // Windows cannot rename over an existing file.
    fs.copyFileSync(from, to);
    fs.unlinkSync(from);
  }
}

function isStaleLock(lockDir: string): boolean {
  try {
    const owner = fs.readFileSync(path.join(lockDir, 'owner'), 'utf8').trim().split('\n');
    const pid = Number(owner[0]);
    const createdAt = Number(owner[1]);
    if (Number.isFinite(pid) && pid > 0 && !isPidAlive(pid)) {
      return true;
    }
    if (Number.isFinite(createdAt) && Date.now() - createdAt > 30000) {
      return true;
    }
    return false;
  } catch {
    try {
      const stat = fs.statSync(lockDir);
      return Date.now() - stat.mtimeMs > 30000;
    } catch {
      return true;
    }
  }
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function summarize(rows: HealingLogRow[]) {
  const totalHeals = rows.length;
  const successfulHeals = rows.filter((row) => row.healed === 1).length;
  const reviewNeeded = rows.filter((row) => row.needs_review === 1).length;
  const failedHeals = rows.filter((row) => row.healed === 0).length;
  const averageConfidence =
    totalHeals > 0 ? rows.reduce((sum, row) => sum + row.confidence, 0) / totalHeals : 0;
  return { totalHeals, successfulHeals, reviewNeeded, failedHeals, averageConfidence };
}

function sleep(ms: number): void {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    // Busy wait keeps the store synchronous like better-sqlite3.
  }
}
