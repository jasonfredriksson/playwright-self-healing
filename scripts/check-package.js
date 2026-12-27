#!/usr/bin/env node
/**
 * Pack the library and import it from CommonJS and ESM consumers.
 * Each consumer must open a SnapshotStore and use SQLite when it is available.
 */

const { execSync } = require('child_process');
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
} finally {
  fs.rmSync(packDir, { recursive: true, force: true });
  fs.rmSync(tarball, { force: true });
}
