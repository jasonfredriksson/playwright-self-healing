#!/usr/bin/env node

/**
 * CLI initializer for playwright-self-healing.
 *
 * Run: npx self-healing-init
 *
 * Creates the snapshot database and optionally scaffolds
 * configuration into the user's playwright.config.ts.
 */

const path = require('path');
const fs = require('fs');

const HEALING_DIR = '.healing-data';
const DB_FILE = 'snapshots.db';

console.log('');
console.log('🩹 playwright-self-healing — Setup');
console.log('─'.repeat(45));
console.log('');

// 1. Create .healing-data directory
const dataDir = path.join(process.cwd(), HEALING_DIR);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
  console.log(`✅ Created ${HEALING_DIR}/ directory`);
} else {
  console.log(`✓  ${HEALING_DIR}/ already exists`);
}

// 2. Initialize the SQLite database when a SQLite driver is available.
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
  const dbPath = path.join(dataDir, DB_FILE);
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
  console.log(`✅ Database initialized at ${HEALING_DIR}/${DB_FILE}`);
} catch (err) {
  console.warn(`⚠️  SQLite could not be initialized: ${err.message}`);
  console.log('   PSH will fall back to JSON snapshot storage at runtime.');
}

// 3. Add .healing-data to .gitignore if not already there
const gitignorePath = path.join(process.cwd(), '.gitignore');
if (fs.existsSync(gitignorePath)) {
  const content = fs.readFileSync(gitignorePath, 'utf-8');
  if (!content.includes('.healing-data')) {
    fs.appendFileSync(gitignorePath, '\n# Self-healing test snapshots\n.healing-data/\n');
    console.log('✅ Added .healing-data/ to .gitignore');
  } else {
    console.log('✓  .healing-data/ already in .gitignore');
  }
} else {
  fs.writeFileSync(gitignorePath, '# Self-healing test snapshots\n.healing-data/\n');
  console.log('✅ Created .gitignore with .healing-data/');
}

// 4. Create reports directory
const reportsDir = path.join(dataDir, 'reports');
if (!fs.existsSync(reportsDir)) {
  fs.mkdirSync(reportsDir, { recursive: true });
  console.log(`✅ Created ${HEALING_DIR}/reports/ directory`);
}

// 5. Print next steps
console.log('');
console.log('─'.repeat(45));
console.log('');
console.log('📋 Next steps:');
console.log('');
console.log('  1. Add the reporter to your playwright.config.ts:');
console.log('');
console.log('     reporter: [');
console.log("       ['html'],");
console.log("       ['playwright-self-healing/reporter'],");
console.log('     ],');
console.log('');
console.log('  2. Import fixtures in your test files:');
console.log('');
console.log("     import { test, expect } from 'playwright-self-healing/fixtures';");
console.log('');
console.log('  3. Use healablePage instead of page:');
console.log('');
console.log("     test('my test', async ({ healablePage }) => {");
console.log("       await healablePage.goto('https://myapp.com');");
console.log("       await healablePage.locator('#btn').click();");
console.log('     });');
console.log('');
console.log('  4. Run your tests:');
console.log('');
console.log('     npx playwright test');
console.log('');
console.log('🩹 Happy healing!');
console.log('');
