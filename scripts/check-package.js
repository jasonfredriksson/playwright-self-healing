#!/usr/bin/env node
/**
 * Pack the library and import it from CommonJS and ESM consumers.
 * Each consumer must open a SnapshotStore and use SQLite when it is available.
 *
 * Also verifies pnpm-style isolation: an ESM and a CJS consumer where
 * better-sqlite3 is ONLY reachable from inside the package's own
 * node_modules (not hoisted to the consumer root), and the consumer is run
 * from a cwd that has no better-sqlite3 at all. This catches regressions
 * where the ESM build resolves native deps relative to process.cwd()
 * instead of the built file.
 */

const { execSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const packDir = fs.mkdtempSync(path.join(os.tmpdir(), 'psh-pack-'));
const tarballName = execSync('npm pack --silent', { cwd: root, encoding: 'utf8' }).trim();
const tarball = path.join(root, tarballName);

function writeConsumer(kind) {
  const dir = path.join(packDir, kind);
  fs.mkdirSync(dir);
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify(
      {
        name: `psh-${kind}-consumer`,
        private: true,
        type: kind === 'esm' ? 'module' : 'commonjs',
      },
      null,
      2
    )
  );
  execSync(`npm install "${tarball}" @playwright/test@1.66.1 --silent`, {
    cwd: dir,
    stdio: 'inherit',
  });
  return dir;
}

/**
 * Build a pnpm-like layout:
 *
 *   isolated/
 *     consumer/
 *       package.json  (type: esm or commonjs)
 *       check.(mjs|cjs)
 *       node_modules/
 *         @playwright/test/...                     (installed normally)
 *         playwright-self-healing -> ../store/.../node_modules/playwright-self-healing
 *     store/playwright-self-healing-<v>/node_modules/
 *       playwright-self-healing/                   (tarball install)
 *       better-sqlite3/                            (copied from root)
 *
 * better-sqlite3 is NOT hoisted into consumer/node_modules — it is only
 * reachable via the package's sibling in `store/`. The check script runs
 * with cwd = a sibling `runner-cwd` directory that has nothing installed,
 * so cwd-based `createRequire` cannot resolve better-sqlite3. If the fix
 * works, the package's own createRequire (rooted at the built file) still
 * resolves it.
 */
function buildIsolated(kind) {
  const base = path.join(packDir, `isolated-${kind}`);
  const consumer = path.join(base, 'consumer');
  const store = path.join(base, 'store', 'playwright-self-healing-pkg', 'node_modules');
  const runnerCwd = path.join(base, 'runner-cwd');
  fs.mkdirSync(store, { recursive: true });
  fs.mkdirSync(runnerCwd, { recursive: true });
  fs.mkdirSync(consumer, { recursive: true });

  // 1. Install the tarball into the store dir
  fs.writeFileSync(
    path.join(store, '..', 'package.json'),
    JSON.stringify({ name: 'store', private: true }, null, 2)
  );
  execSync(`npm install "${tarball}" --no-save --silent`, {
    cwd: path.join(store, '..'),
    stdio: 'inherit',
  });

  // 2. Copy better-sqlite3 beside the installed package (not into the
  //    consumer root), so it is only reachable from the package's own
  //    installed location.
  const srcBetter = path.join(root, 'node_modules', 'better-sqlite3');
  const dstBetter = path.join(store, 'better-sqlite3');
  fs.cpSync(srcBetter, dstBetter, { recursive: true, dereference: true });

  // 3. Prime consumer with the peer dep, THEN create the symlink so npm's
  //    own install does not clobber it.
  fs.writeFileSync(
    path.join(consumer, 'package.json'),
    JSON.stringify(
      { name: `psh-isolated-${kind}-consumer`, private: true, type: kind === 'esm' ? 'module' : 'commonjs' },
      null,
      2
    )
  );
  execSync('npm install @playwright/test@1.66.1 --no-save --silent', {
    cwd: consumer,
    stdio: 'inherit',
  });
  const consumerNm = path.join(consumer, 'node_modules');
  fs.mkdirSync(consumerNm, { recursive: true });
  const linkTarget = path.join(store, 'playwright-self-healing');
  const linkPath = path.join(consumerNm, 'playwright-self-healing');
  if (process.platform === 'win32') {
    // junction works for dirs on all Windows filesystems without admin rights
    fs.symlinkSync(linkTarget, linkPath, 'junction');
  } else {
    fs.symlinkSync(linkTarget, linkPath);
  }

  return { consumer, runnerCwd };
}

function runIsolated(kind) {
  const { consumer, runnerCwd } = buildIsolated(kind);
  const scriptName = kind === 'esm' ? 'check.mjs' : 'check.cjs';
  const script = path.join(consumer, scriptName);
  const body = kind === 'esm'
    ? `import fs from 'fs';
import os from 'os';
import path from 'path';
import { SnapshotStore } from 'playwright-self-healing';
const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'psh-iso-store-')), 'snapshots.db');
const store = new SnapshotStore(dbPath);
if (store.backend !== 'sqlite') {
  throw new Error('pnpm-isolated ESM backend was ' + store.backend);
}
if (store.sqliteDriver !== 'better-sqlite3') {
  throw new Error('pnpm-isolated ESM sqliteDriver was ' + store.sqliteDriver + ' — the ESM build is resolving deps relative to process.cwd() instead of the built file');
}
store.close();
console.log('pnpm-isolated ESM: better-sqlite3 loaded via package-relative resolution.');
`
    : `const fs = require('fs');
const os = require('os');
const path = require('path');
const { SnapshotStore } = require('playwright-self-healing');
const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'psh-iso-store-')), 'snapshots.db');
const store = new SnapshotStore(dbPath);
if (store.backend !== 'sqlite') {
  throw new Error('pnpm-isolated CJS backend was ' + store.backend);
}
if (store.sqliteDriver !== 'better-sqlite3') {
  throw new Error('pnpm-isolated CJS sqliteDriver was ' + store.sqliteDriver);
}
store.close();
console.log('pnpm-isolated CJS: better-sqlite3 loaded via package-relative resolution.');
`;
  fs.writeFileSync(script, body);
  // Run with cwd set to a sibling dir that has NOTHING installed. That is
  // the pre-fix failure mode for the ESM build.
  const result = spawnSync(process.execPath, [script], {
    cwd: runnerCwd,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    throw new Error(`pnpm-isolated ${kind.toUpperCase()} consumer exited with status ${result.status}`);
  }
}

try {
  const cjsDir = writeConsumer('cjs');
  execSync(
    `node -e "
      const fs = require('fs');
      const os = require('os');
      const path = require('path');
      const psh = require('playwright-self-healing');
      const fixtures = require('playwright-self-healing/fixtures');
      const reporter = require('playwright-self-healing/reporter');
      if (!psh.HealablePage || !fixtures.test || !reporter.SelfHealingReporter) process.exit(1);
      const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'psh-cjs-store-')), 'snapshots.db');
      const store = new psh.SnapshotStore(dbPath);
      if (store.backend !== 'sqlite') {
        console.error('CommonJS SnapshotStore backend was', store.backend);
        process.exit(1);
      }
      store.upsertSnapshot({
        snapshotKey: 'cjs::test::#ok',
        testFile: 'cjs',
        testName: 'test',
        originalSelector: '#ok',
        tagName: 'button',
        textContent: 'OK',
        attributes: '{}',
        domContext: '{}',
        boundingBox: null,
        ariaRole: null,
        ariaLabel: null,
        capturedAt: new Date().toISOString(),
        resolvedSelector: '#ok',
      });
      if (!store.getSnapshot('cjs', 'test', '#ok')) process.exit(1);
      store.close();
    "`,
    { cwd: cjsDir, stdio: 'inherit' }
  );

  const esmDir = writeConsumer('esm');
  fs.writeFileSync(
    path.join(esmDir, 'check.mjs'),
    `import fs from 'fs';
import os from 'os';
import path from 'path';
import { HealablePage, createConfig, SnapshotStore } from 'playwright-self-healing';
import { test, expect } from 'playwright-self-healing/fixtures';
import { SelfHealingReporter } from 'playwright-self-healing/reporter';
if (!HealablePage || !createConfig || !test || !expect || !SelfHealingReporter) {
  throw new Error('ESM consumer failed to import PSH');
}
const dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'psh-esm-store-')), 'snapshots.db');
const store = new SnapshotStore(dbPath);
if (store.backend !== 'sqlite') {
  throw new Error('ESM SnapshotStore backend was ' + store.backend);
}
store.upsertSnapshot({
  snapshotKey: 'esm::test::#ok',
  testFile: 'esm',
  testName: 'test',
  originalSelector: '#ok',
  tagName: 'button',
  textContent: 'OK',
  attributes: '{}',
  domContext: '{}',
  boundingBox: null,
  ariaRole: null,
  ariaLabel: null,
  capturedAt: new Date().toISOString(),
  resolvedSelector: '#ok',
});
if (!store.getSnapshot('esm', 'test', '#ok')) {
  throw new Error('ESM SnapshotStore failed to read a snapshot');
}
store.close();
`
  );
  execSync('node check.mjs', { cwd: esmDir, stdio: 'inherit' });
  console.log('Packed package loaded as both CommonJS and ESM with SQLite storage.');

  runIsolated('cjs');
  runIsolated('esm');
  console.log('Packed package resolves better-sqlite3 under pnpm-style isolation (ESM + CJS).');
} finally {
  fs.rmSync(packDir, { recursive: true, force: true });
  fs.rmSync(tarball, { force: true });
}
