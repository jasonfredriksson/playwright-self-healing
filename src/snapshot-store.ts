/**
 * Snapshot Store — SQLite-backed storage for element snapshots.
 *
 * Stores the last-known-good state of every element interacted with
 * during passing tests. Used by the healing engine to find matching
 * candidates when locators fail.
 */

import Database from 'better-sqlite3';
import * as path from 'path';
import * as fs from 'fs';
import { ElementSnapshot } from './types';

export class SnapshotStore {
  private db: Database.Database;

  constructor(dbPath: string) {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.initialize();
  }

  /** Create the schema if it doesn't exist. */
  private initialize(): void {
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
    `);
  }

  /**
   * Generate a unique snapshot key from test context and selector.
   */
  static makeKey(testFile: string, testName: string, selector: string): string {
    return `${testFile}::${testName}::${selector}`;
  }

  /**
   * Save or update an element snapshot.
   * Called when a locator succeeds (to keep the store current).
   */
  upsertSnapshot(snapshot: ElementSnapshot): void {
    const stmt = this.db.prepare(`
      INSERT INTO element_snapshots (
        snapshot_key, test_file, test_name, original_selector,
        tag_name, text_content, attributes, dom_context,
        bounding_box, aria_role, aria_label, captured_at, resolved_selector
      ) VALUES (
        @snapshotKey, @testFile, @testName, @originalSelector,
        @tagName, @textContent, @attributes, @domContext,
        @boundingBox, @ariaRole, @ariaLabel, @capturedAt, @resolvedSelector
      )
      ON CONFLICT(snapshot_key) DO UPDATE SET
        tag_name = @tagName,
        text_content = @textContent,
        attributes = @attributes,
        dom_context = @domContext,
        bounding_box = @boundingBox,
        aria_role = @ariaRole,
        aria_label = @ariaLabel,
        captured_at = @capturedAt,
        resolved_selector = @resolvedSelector
    `);

    stmt.run({
      snapshotKey: snapshot.snapshotKey,
      testFile: snapshot.testFile,
      testName: snapshot.testName,
      originalSelector: snapshot.originalSelector,
      tagName: snapshot.tagName,
      textContent: snapshot.textContent,
      attributes: snapshot.attributes,
      domContext: snapshot.domContext,
      boundingBox: snapshot.boundingBox,
      ariaRole: snapshot.ariaRole,
      ariaLabel: snapshot.ariaLabel,
      capturedAt: snapshot.capturedAt,
      resolvedSelector: snapshot.resolvedSelector,
    });
  }

  /**
   * Retrieve the last-known-good snapshot for a given selector in a test.
   */
  getSnapshot(testFile: string, testName: string, selector: string): ElementSnapshot | null {
    const key = SnapshotStore.makeKey(testFile, testName, selector);
    const row = this.db.prepare(
      'SELECT * FROM element_snapshots WHERE snapshot_key = ?'
    ).get(key) as any;

    if (!row) return null;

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

  /**
   * Get all snapshots for a specific test.
   */
  getSnapshotsForTest(testFile: string, testName: string): ElementSnapshot[] {
    const rows = this.db.prepare(
      'SELECT * FROM element_snapshots WHERE test_file = ? AND test_name = ?'
    ).all(testFile, testName) as any[];

    return rows.map((row) => ({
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
    }));
  }

  /**
   * Log a healing event (whether successful or not).
   */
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
    this.db.prepare(`
      INSERT INTO healing_log (
        test_file, test_name, original_selector, healed_selector,
        confidence, needs_review, healed, explanation, score_breakdown, created_at
      ) VALUES (
        @testFile, @testName, @originalSelector, @healedSelector,
        @confidence, @needsReview, @healed, @explanation, @scoreBreakdown, @createdAt
      )
    `).run({
      ...event,
      needsReview: event.needsReview ? 1 : 0,
      healed: event.healed ? 1 : 0,
      createdAt: new Date().toISOString(),
    });
  }

  /**
   * Get all healing events (for reporting).
   */
  getHealingLog(testFile?: string, testName?: string): any[] {
    if (testFile && testName) {
      return this.db.prepare(
        'SELECT * FROM healing_log WHERE test_file = ? AND test_name = ? ORDER BY created_at DESC'
      ).all(testFile, testName);
    }
    if (testFile) {
      return this.db.prepare(
        'SELECT * FROM healing_log WHERE test_file = ? ORDER BY created_at DESC'
      ).all(testFile);
    }
    return this.db.prepare(
      'SELECT * FROM healing_log ORDER BY created_at DESC'
    ).all();
  }

  /**
   * Get summary statistics for healing events.
   */
  getHealingStats(): {
    totalHeals: number;
    successfulHeals: number;
    reviewNeeded: number;
    failedHeals: number;
    averageConfidence: number;
  } {
    const row = this.db.prepare(`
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

  /**
   * Remove all snapshots for a test (useful when tests are deleted/renamed).
   */
  clearSnapshotsForTest(testFile: string, testName: string): void {
    this.db.prepare(
      'DELETE FROM element_snapshots WHERE test_file = ? AND test_name = ?'
    ).run(testFile, testName);
  }

  /**
   * Remove stale snapshots older than a given number of days.
   */
  pruneOldSnapshots(daysOld: number): number {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - daysOld);
    const result = this.db.prepare(
      'DELETE FROM element_snapshots WHERE captured_at < ?'
    ).run(cutoff.toISOString());
    return result.changes;
  }

  /** Close the database connection. */
  close(): void {
    this.db.close();
  }
}
