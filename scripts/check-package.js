#!/usr/bin/env node
/**
 * Pack the library and import it from CommonJS and ESM consumers.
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
    `node -e "const psh = require('playwright-self-healing'); const fixtures = require('playwright-self-healing/fixtures'); const reporter = require('playwright-self-healing/reporter'); if (!psh.HealablePage || !fixtures.test || !reporter.SelfHealingReporter) process.exit(1);"`,
    { cwd: cjsDir, stdio: 'inherit' }
  );

  const esmDir = writeConsumer('esm');
  fs.writeFileSync(
    path.join(esmDir, 'check.mjs'),
    `import { HealablePage, createConfig } from 'playwright-self-healing';
import { test, expect } from 'playwright-self-healing/fixtures';
import { SelfHealingReporter } from 'playwright-self-healing/reporter';
if (!HealablePage || !createConfig || !test || !expect || !SelfHealingReporter) {
  throw new Error('ESM consumer failed to import PSH');
}
`
  );
  execSync('node check.mjs', { cwd: esmDir, stdio: 'inherit' });
  console.log('Packed package loaded as both CommonJS and ESM.');
} finally {
  fs.rmSync(packDir, { recursive: true, force: true });
  fs.rmSync(tarball, { force: true });
}
