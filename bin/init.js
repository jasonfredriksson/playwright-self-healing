#!/usr/bin/env node

/**
 * Optional CLI initializer for playwright-self-healing.
 *
 * Nothing needs to be run before writing tests: the snapshot store creates
 * `.healing-data/` on first use and the reporter creates its own output
 * directory. This command is a convenience for suites that want the
 * directory and `.gitignore` entry set up ahead of time.
 *
 * Run: npx self-healing-init
 */

const path = require('path');
const fs = require('fs');

const HEALING_DIR = '.healing-data';
const DB_FILE = 'snapshots.db';

console.log('');
console.log('playwright-self-healing — optional setup');
console.log('(the runtime auto-creates these on first use; this is just convenience)');
console.log('');

const dataDir = path.join(process.cwd(), HEALING_DIR);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
  console.log(`created ${HEALING_DIR}/`);
} else {
  console.log(`${HEALING_DIR}/ already exists`);
}

const reportsDir = path.join(dataDir, 'reports');
if (!fs.existsSync(reportsDir)) {
  fs.mkdirSync(reportsDir, { recursive: true });
  console.log(`created ${HEALING_DIR}/reports/`);
}

try {
  let db;
  try {
    const Database = require('better-sqlite3');
    db = new Database(path.join(dataDir, DB_FILE));
    db.pragma('journal_mode = WAL');
    db.pragma('busy_timeout = 5000');
  } catch {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(path.join(dataDir, DB_FILE));
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA busy_timeout = 5000');
  }
  db.exec(`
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
    CREATE INDEX IF NOT EXISTS idx_snapshot_key ON element_snapshots(snapshot_key);
    CREATE INDEX IF NOT EXISTS idx_test_file_name ON element_snapshots(test_file, test_name);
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
    CREATE INDEX IF NOT EXISTS idx_healing_test ON healing_log(test_file, test_name);
    CREATE TABLE IF NOT EXISTS heal_runs (
      run_id TEXT PRIMARY KEY,
      heal_count INTEGER NOT NULL DEFAULT 0
    );
  `);
  db.close();
  console.log(`initialized ${HEALING_DIR}/${DB_FILE}`);
} catch (err) {
  console.warn(`SQLite not available (${err.message}); runtime will fall back to JSON storage.`);
}

const gitignorePath = path.join(process.cwd(), '.gitignore');
if (fs.existsSync(gitignorePath)) {
  const content = fs.readFileSync(gitignorePath, 'utf-8');
  if (!content.includes('.healing-data')) {
    fs.appendFileSync(gitignorePath, '\n# playwright-self-healing snapshots\n.healing-data/\n');
    console.log('added .healing-data/ to .gitignore');
  } else {
    console.log('.healing-data/ already in .gitignore');
  }
} else {
  fs.writeFileSync(gitignorePath, '# playwright-self-healing snapshots\n.healing-data/\n');
  console.log('created .gitignore with .healing-data/');
}

console.log('');
console.log('Next: declare page objects in pages/, register them with definePageObjects()');
console.log('in a fixtures module, and write tests in terms of user actions. See the README.');
console.log('');
