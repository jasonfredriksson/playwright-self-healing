import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const repoRoot = path.resolve(__dirname, '..', '..');

let project: string;

function write(rel: string, content: string): void {
  const full = path.join(project, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function playwright(args: string[], env: Record<string, string> = {}) {
  // Use the fixture project's own Playwright copy so @playwright/test is loaded once.
  const cli = path.join(project, 'node_modules', '@playwright', 'test', 'cli.js');
  const result = spawnSync(process.execPath, [cli, 'test', ...args], {
    cwd: project,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 120000,
  });
  return { status: result.status, output: (result.stdout || '') + (result.stderr || '') };
}

function approve(args: string[]) {
  const result = spawnSync(process.execPath, [path.join(repoRoot, 'bin', 'approve.js'), ...args], {
    cwd: project,
    encoding: 'utf8',
    timeout: 60000,
  });
  return { status: result.status, output: (result.stdout || '') + (result.stderr || '') };
}

function report(): any {
  const candidates = [
    path.join(project, '.healing-data', 'reports', 'healing-report.json'),
    path.join(project, 'tests', '.healing-data', 'reports', 'healing-report.json'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error('healing report not written');
  return { file: found, json: JSON.parse(fs.readFileSync(found, 'utf8')) };
}

beforeAll(() => {
  spawnSync('npm', ['run', 'build'], { cwd: repoRoot, stdio: 'ignore', shell: process.platform === 'win32' });
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'psh-strict-e2e-'));

  write('package.json', JSON.stringify({ name: 'psh-strict-fixture', private: true }));
  // A real copy of the built package, never a symlink or junction.
  fs.cpSync(path.join(repoRoot, 'dist'), path.join(project, 'node_modules', 'playwright-self-healing', 'dist'), {
    recursive: true,
  });
  fs.copyFileSync(
    path.join(repoRoot, 'package.json'),
    path.join(project, 'node_modules', 'playwright-self-healing', 'package.json')
  );
  fs.cpSync(path.join(repoRoot, 'bin'), path.join(project, 'node_modules', 'playwright-self-healing', 'bin'), {
    recursive: true,
  });
  for (const dep of ['@playwright', 'playwright', 'playwright-core']) {
    const src = path.join(repoRoot, 'node_modules', dep);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(project, 'node_modules', dep), { recursive: true });
    }
  }

  write(
    'server.js',
    [
      "const http = require('http');",
      'http.createServer((req, res) => {',
      "  res.setHeader('content-type', 'text/html');",
      "  if (req.url.includes('v=2')) {",
      '    res.end(\'<label for="e">Email address</label><input id="e" /><button id="login-btn-new" type="button">Log in</button>\');',
      '  } else {',
      '    res.end(\'<label for="e">Email</label><input id="e" /><button id="login-btn" type="button">Log in</button>\');',
      '  }',
      '}).listen(4299);',
      '',
    ].join('\n')
  );
  write(
    'pages/LoginPage.ts',
    [
      "import { BasePage } from 'playwright-self-healing';",
      '',
      'export class LoginPage extends BasePage {',
      "  get emailInput() { return this.healablePage.getByLabel('Email'); }",
      "  get submitButton() { return this.healablePage.locator('#login-btn'); }",
      "  async open(version: string) { await this.healablePage.goto('/login.html?v=' + version); }",
      '  async submit() {',
      "    await this.emailInput.fill('user@example.com');",
      '    await this.submitButton.click();',
      '  }',
      '}',
      '',
    ].join('\n')
  );
  write(
    'tests/fixtures.ts',
    [
      "import { definePageObjects, expect } from 'playwright-self-healing/fixtures';",
      "import { LoginPage } from '../pages/LoginPage';",
      'export const test = definePageObjects({ loginPage: (healablePage) => new LoginPage(healablePage) });',
      'export { expect };',
      '',
    ].join('\n')
  );
  write(
    'tests/login.spec.ts',
    [
      "import { test } from './fixtures';",
      "test('submits', async ({ loginPage }) => {",
      "  await loginPage.open(process.env.APP_VERSION || '1');",
      '  await loginPage.submit();',
      '});',
      '',
    ].join('\n')
  );
  write(
    'playwright.config.ts',
    [
      'export default {',
      "  testDir: './tests',",
      "  reporter: [['list'], ['playwright-self-healing/reporter']],",
      '  use: {',
      "    baseURL: 'http://127.0.0.1:4299',",
      '    healingConfig: {',
      '      maxUnreviewedHeals: process.env.STRICT === "off" ? undefined : 0,',
      '      probeTimeout: 300,',
      '      healGraceTimeout: 300,',
      '      timeout: 3000,',
      '    },',
      '  },',
      '  webServer: {',
      "    command: 'node server.js',",
      "    url: 'http://127.0.0.1:4299/login.html',",
      '    reuseExistingServer: true,',
      '  },',
      '};',
      '',
    ].join('\n')
  );
});

afterAll(() => {
  if (project) fs.rmSync(project, { recursive: true, force: true });
});

describe('strict heal review end to end', () => {
  it('records snapshots on the first run', () => {
    const run = playwright([]);
    expect(run.status, run.output).toBe(0);
  });

  it('fails the run when auto-heals are not approved, and suggests page-object patches', () => {
    const run = playwright([], { APP_VERSION: '2' });
    expect(run.status, run.output).toBe(1);
    expect(run.output).toContain('[PSH strict review]');
    expect(run.output).toContain('exceed');
    expect(run.output).toContain('npx self-healing-approve');

    const { json } = report();
    const healed = json.events.filter((e: any) => e.healed);
    expect(healed.length).toBeGreaterThanOrEqual(1);
    expect(json.strictReview.exceeded).toBe(true);
    const submit = healed.find((e: any) => e.originalSelector === '#login-btn');
    expect(submit.suggestedPatch).toMatchObject({ file: 'pages/LoginPage.ts', located: true });
    expect(submit.suggestedPatch.diff).toContain("#login-btn-new");
    const email = healed.find((e: any) => e.originalSelector === 'getByLabel("Email")');
    if (email) {
      expect(email.suggestedPatch.file).toBe('pages/LoginPage.ts');
    }
  });

  it('approves the heals from the last report with the CLI', () => {
    const { file } = report();
    const rel = path.relative(project, file);
    const dry = approve(['--report', rel, '--dry-run']);
    expect(dry.status, dry.output).toBe(0);
    expect(dry.output).toContain('Would approve');
    expect(fs.existsSync(path.join(project, '.healing-data', 'approved-heals.json'))).toBe(false);

    const done = approve(['--report', rel]);
    expect(done.status, done.output).toBe(0);
    expect(done.output).toContain('Approved');
    const approved = JSON.parse(
      fs.readFileSync(path.join(project, '.healing-data', 'approved-heals.json'), 'utf8')
    );
    expect(approved.version).toBe(1);
    expect(approved.approved.length).toBeGreaterThanOrEqual(1);

    const list = approve(['--list']);
    expect(list.status, list.output).toBe(0);
    expect(list.output).toContain('#login-btn');
  });

  it('passes once the heals are approved', () => {
    const run = playwright([], { APP_VERSION: '2' });
    expect(run.status, run.output).toBe(0);
    expect(run.output).toContain('[PSH strict review] 0 unreviewed');
  });

  it('does not fail when maxUnreviewedHeals is not set', () => {
    fs.rmSync(path.join(project, '.healing-data', 'approved-heals.json'), { force: true });
    const run = playwright([], { APP_VERSION: '2', STRICT: 'off' });
    expect(run.status, run.output).toBe(0);
    expect(run.output).not.toContain('[PSH strict review]');
  });
});
