/**
 * Snapshot Store — persistence for element snapshots.
 *
 * Prefers SQLite so existing `.healing-data/snapshots.db` files keep working
 * and parallel Playwright workers can share WAL mode. If native SQLite cannot
 * be loaded, a locked JSON file store is used instead.
 */

import * as path from 'path';
import * as fs from 'fs';
import { StorageBackend } from './config';
import { JsonSnapshotBackend } from './json-store';
import { openSqliteDatabase, SqliteDatabase, SqliteDriver, SqliteStatement } from './sqlite-backend';
import { ElementSnapshot } from './types';

export class SnapshotStore {
  private db: SqliteDatabase | null = null;
  private json: JsonSnapshotBackend | null = null;
  private upsertStmt: SqliteStatement | null = null;
  private getStmt: SqliteStatement | null = null;
  private logStmt: SqliteStatement | null = null;
  readonly backend: 'sqlite' | 'json';
  /** @internal Which SQLite driver loaded; used by the pnpm-isolation packaging test. */
  readonly sqliteDriver: SqliteDriver | null;

  constructor(dbPath: string, storage: StorageBackend = 'auto') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    if (storage !== 'json') {
      this.db = openSqliteDatabase(dbPath);
    }

    if (this.db) {
      this.backend = 'sqlite';
      this.sqliteDriver = this.db.driver;
      this.db.pragma('journal_mode = WAL');
      this.db.pragma('busy_timeout = 5000');
      this.db.pragma('foreign_keys = ON');
      this.initializeSqlite();
    } else if (storage === 'sqlite') {
      throw new Error(
        '[Self-Healing] SQLite storage was requested but neither better-sqlite3 nor node:sqlite could be loaded.'
      );
    } else if (storage === 'auto' && fs.existsSync(dbPath)) {
      throw new Error(
        `[Self-Healing] Found existing SQLite snapshots at ${dbPath}, but neither better-sqlite3 nor node:sqlite could be loaded. Refusing to ignore that database and fall back to JSON.`
      );
    } else {
      this.backend = 'json';
      this.sqliteDriver = null;
      this.json = new JsonSnapshotBackend(dbPath);
    }
  }

  private initializeSqlite(): void {
    if (!this.db) return;

    this.db.exec(`
      CREATE TABLE IF NOT EXISTS element_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        snapshot_key TEXT UNIQUE NOT NULL,
        test_file TEXT NOT NULL,
        test_name TEXT NOT NULL,
        original_selector TEXT NOT NULL,
        tag_name TEXT NOT NULL,
        text_content TEXT DEFAULT '',
        attributes TEXT DEFAULT '{}',
        dom_context TEXT DEFAULT '{}',
        bounding_box TEXT,
        aria_role TEXT,
        aria_label TEXT,
        captured_at TEXT NOT NULL,
        resolved_selector TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_snapshot_key
        ON element_snapshots(snapshot_key);

      CREATE INDEX IF NOT EXISTS idx_test_file_name
        ON element_snapshots(test_file, test_name);

      CREATE TABLE IF NOT EXISTS healing_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        test_file TEXT NOT NULL,
        test_name TEXT NOT NULL,
        original_selector TEXT NOT NULL,
        healed_selector TEXT,
        confidence REAL NOT NULL,
        needs_review INTEGER NOT NULL DEFAULT 0,
        healed INTEGER NOT NULL DEFAULT 0,
        explanation TEXT DEFAULT '',
        score_breakdown TEXT DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_healing_test
        ON healing_log(test_file, test_name);

      CREATE TABLE IF NOT EXISTS heal_runs (
        run_id TEXT PRIMARY KEY,
        heal_count INTEGER NOT NULL DEFAULT 0
      );
    `);

    this.upsertStmt = this.db.prepare(`
      INSERT INTO element_snapshots (
        snapshot_key, test_file, test_name, original_selector,
        tag_name, text_content, attributes, dom_context,
        bounding_box, aria_role, aria_label, captured_at, resolved_selector
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(snapshot_key) DO UPDATE SET
        tag_name = excluded.tag_name,
        text_content = excluded.text_content,
        attributes = excluded.attributes,
        dom_context = excluded.dom_context,
        bounding_box = excluded.bounding_box,
        aria_role = excluded.aria_role,
        aria_label = excluded.aria_label,
        captured_at = excluded.captured_at,
        resolved_selector = excluded.resolved_selector
    `);
    this.getStmt = this.db.prepare('SELECT * FROM element_snapshots WHERE snapshot_key = ?');
    this.logStmt = this.db.prepare(`
      INSERT INTO healing_log (
        test_file, test_name, original_selector, healed_selector,
        confidence, needs_review, healed, explanation, score_breakdown, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
  }

  static makeKey(testFile: string, testName: string, selector: string): string {
    return `${testFile}::${testName}::${selector}`;
  }

  upsertSnapshot(snapshot: ElementSnapshot): void {
    if (this.json) {
      this.json.upsertSnapshot(snapshot);
      return;
    }

    this.upsertStmt!.run(
      snapshot.snapshotKey,
      snapshot.testFile,
      snapshot.testName,
      snapshot.originalSelector,
      snapshot.tagName,
      snapshot.textContent,
      snapshot.attributes,
      snapshot.domContext,
      snapshot.boundingBox,
      snapshot.ariaRole,
      snapshot.ariaLabel,
      snapshot.capturedAt,
      snapshot.resolvedSelector
    );
  }

  getSnapshot(testFile: string, testName: string, selector: string): ElementSnapshot | null {
    const key = SnapshotStore.makeKey(testFile, testName, selector);
    if (this.json) {
      return this.json.getSnapshot(key);
    }

    const row = this.getStmt!.get(key);
    return row ? mapSnapshot(row) : null;
  }

  getSnapshotsForTest(testFile: string, testName: string): ElementSnapshot[] {
    if (this.json) {
      return this.json.getSnapshotsForTest(testFile, testName);
    }

    const rows = this.db!.prepare(
      'SELECT * FROM element_snapshots WHERE test_file = ? AND test_name = ?'
    ).all(testFile, testName);
    return rows.map(mapSnapshot);
  }

  logHealingEvent(event: {
    testFile: string;
    testName: string;
    originalSelector: string;
    healedSelector: string | null;
    confidence: number;
    needsReview: boolean;
    healed: boolean;
    explanation: string;
    scoreBreakdown: string;
  }): void {
    const createdAt = new Date().toISOString();
    if (this.json) {
      this.json.logHealingEvent({
        test_file: event.testFile,
        test_name: event.testName,
        original_selector: event.originalSelector,
        healed_selector: event.healedSelector,
        confidence: event.confidence,
        needs_review: event.needsReview ? 1 : 0,
        healed: event.healed ? 1 : 0,
        explanation: event.explanation,
        score_breakdown: event.scoreBreakdown,
        created_at: createdAt,
      });
      return;
    }

    this.logStmt!.run(
      event.testFile,
      event.testName,
      event.originalSelector,
      event.healedSelector,
      event.confidence,
      event.needsReview ? 1 : 0,
      event.healed ? 1 : 0,
      event.explanation,
      event.scoreBreakdown,
      createdAt
    );
  }

  getHealingLog(testFile?: string, testName?: string): any[] {
    if (this.json) {
      return this.json.getHealingLog(testFile, testName);
    }

    if (testFile && testName) {
      return this.db!.prepare(
        'SELECT * FROM healing_log WHERE test_file = ? AND test_name = ? ORDER BY created_at DESC'
      ).all(testFile, testName);
    }
    if (testFile) {
      return this.db!.prepare(
        'SELECT * FROM healing_log WHERE test_file = ? ORDER BY created_at DESC'
      ).all(testFile);
    }
    return this.db!.prepare(
      'SELECT * FROM healing_log ORDER BY created_at DESC'
    ).all();
  }

  getHealingStats(): {
    totalHeals: number;
    successfulHeals: number;
    reviewNeeded: number;
    failedHeals: number;
    averageConfidence: number;
  } {
    if (this.json) {
      return this.json.getHealingStats();
    }

    const row = this.db!.prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN healed = 1 THEN 1 ELSE 0 END) as successful,
        SUM(CASE WHEN needs_review = 1 THEN 1 ELSE 0 END) as review,
        SUM(CASE WHEN healed = 0 THEN 1 ELSE 0 END) as failed,
        AVG(confidence) as avg_confidence
      FROM healing_log
    `).get() as any;

    return {
      totalHeals: row.total || 0,
      successfulHeals: row.successful || 0,
      reviewNeeded: row.review || 0,
      failedHeals: row.failed || 0,
      averageConfidence: row.avg_confidence || 0,
    };
  }

  clearSnapshotsForTest(testFile: string, testName: string): void {
    if (this.json) {
      this.json.clearSnapshotsForTest(testFile, testName);
      return;
    }
    this.db!.prepare(
      'DELETE FROM element_snapshots WHERE test_file = ? AND test_name = ?'
    ).run(testFile, testName);
  }

  pruneOldSnapshots(daysOld: number): number {
    if (this.json) {
      return this.json.pruneOldSnapshots(daysOld);
    }
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - daysOld);
    const result = this.db!.prepare(
      'DELETE FROM element_snapshots WHERE captured_at < ?'
    ).run(cutoff.toISOString());
    return result.changes;
  }

  pruneHealingLog(limit: number): number {
    if (limit <= 0) return 0;
    if (this.json) {
      return this.json.pruneHealingLog(limit);
    }

    const countRow = this.db!.prepare('SELECT COUNT(*) as total FROM healing_log').get() as { total: number };
    const extra = (countRow?.total || 0) - limit;
    if (extra <= 0) return 0;

    const result = this.db!.prepare(`
      DELETE FROM healing_log WHERE id IN (
        SELECT id FROM healing_log ORDER BY created_at ASC, id ASC LIMIT ?
      )
    `).run(extra);
    return result.changes;
  }

  incrementRunHeals(runId: string): number {
    if (this.json) {
      return this.json.incrementRunHeals(runId);
    }

    this.db!.prepare(`
      INSERT INTO heal_runs (run_id, heal_count) VALUES (?, 1)
      ON CONFLICT(run_id) DO UPDATE SET heal_count = heal_count + 1
    `).run(runId);
    return this.getRunHeals(runId);
  }

  resetRunHeals(runId: string): void {
    if (this.json) {
      this.json.resetRunHeals(runId);
      return;
    }
    this.db!.prepare('DELETE FROM heal_runs WHERE run_id = ?').run(runId);
  }

  getRunHeals(runId: string): number {
    if (this.json) {
      return this.json.getRunHeals(runId);
    }
    const row = this.db!.prepare('SELECT heal_count FROM heal_runs WHERE run_id = ?').get(runId) as
      | { heal_count: number }
      | undefined;
    return row?.heal_count || 0;
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
    if (this.json) {
      this.json.close();
      this.json = null;
    }
  }
}

function mapSnapshot(row: any): ElementSnapshot {
  return {
    id: row.id,
    snapshotKey: row.snapshot_key,
    testFile: row.test_file,
    testName: row.test_name,
    originalSelector: row.original_selector,
    tagName: row.tag_name,
    textContent: row.text_content,
    attributes: row.attributes,
    domContext: row.dom_context,
    boundingBox: row.bounding_box,
    ariaRole: row.aria_role,
    ariaLabel: row.aria_label,
    capturedAt: row.captured_at,
    resolvedSelector: row.resolved_selector,
  };
}
