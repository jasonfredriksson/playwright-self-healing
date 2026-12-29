import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SelfHealingReporter } from '../../src/reporter';

const dirs: string[] = [];
function project(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psh-reporter-'));
  dirs.push(dir);
  fs.mkdirSync(path.join(dir, 'pages'));
  fs.writeFileSync(
    path.join(dir, 'pages', 'LoginPage.ts'),
    [
      'export class LoginPage {',
      "  get submitButton() { return this.healablePage.getByRole('button', { name: 'Sign in' }); }",
      '}',
      '',
    ].join('\n')
  );
  return dir;
}

afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

function event(overrides: Record<string, unknown> = {}) {
  return {
    testFile: 'tests/login.spec.ts',
    testName: 'signs in',
    originalSelector: 'getByRole("button", name="Sign in")',
    healedSelector: '#submit-new',
    confidence: 0.91,
    needsReview: false,
    healed: true,
    explanation: 'auto heal',
    scoreBreakdown: null,
    timestamp: new Date().toISOString(),
    ...overrides,
  };
}

async function run(
  dir: string,
  events: Array<Record<string, unknown>>,
  options: Record<string, unknown> = {},
  healingConfig: Record<string, unknown> = {}
) {
  const reporter = new SelfHealingReporter({
    outputDir: path.join(dir, 'reports'),
    dbPath: path.join(dir, 'snapshots.db'),
    ...options,
  });
  reporter.onBegin(
    {
      rootDir: dir,
      configFile: path.join(dir, 'playwright.config.ts'),
      projects: [{ use: { healingConfig } }],
    } as any,
    {} as any
  );
  const test = { id: 't1', titlePath: () => ['login.spec.ts', 'signs in'] };
  reporter.onTestBegin(test as any, {} as any);
  reporter.onTestEnd(test as any, {
    annotations: events.map((e) => ({ type: 'self-healing', description: JSON.stringify(e) })),
  } as any);
  const result = await reporter.onEnd({ status: 'passed' } as any);
  const json = JSON.parse(fs.readFileSync(path.join(dir, 'reports', 'healing-report.json'), 'utf8'));
  const html = fs.readFileSync(path.join(dir, 'reports', 'healing-report.html'), 'utf8');
  return { result, json, html };
}

describe('reporter suggested patches', () => {
  it('adds a suggested page-object patch to every heal in JSON and HTML', async () => {
    const dir = project();
    const { json, html, result } = await run(dir, [
      event(),
      event({ originalSelector: '#missing', healedSelector: null, healed: false }),
    ]);
    expect(result).toBeUndefined();
    expect(json.events[0].suggestedPatch).toMatchObject({
      oldLocator: 'getByRole("button", name="Sign in")',
      newLocator: '#submit-new',
      file: 'pages/LoginPage.ts',
      line: 2,
      located: true,
    });
    expect(json.events[0].suggestedPatch.diff).toContain("+  get submitButton() { return this.healablePage.locator('#submit-new'); }");
    expect(json.events[1].suggestedPatch.suggestion).toMatch(/No replacement was applied/);
    expect(json.strictReview.enabled).toBe(false);
    expect(html).toContain('Suggested Page-Object Patch');
    expect(html).toContain('pages/LoginPage.ts:2');
    expect(html).toContain('locator(&#39;#submit-new&#39;)');
    expect(html).not.toContain('Strict review');
  });

  it('can skip patches with suggestPatches: false', async () => {
    const dir = project();
    const { json } = await run(dir, [event()], { suggestPatches: false });
    expect(json.events[0].suggestedPatch).toBeUndefined();
  });
});

describe('reporter strict review', () => {
  it('fails the run when unreviewed heals exceed healingConfig.maxUnreviewedHeals', async () => {
    const dir = project();
    const { result, json, html } = await run(dir, [event()], {}, {
      maxUnreviewedHeals: 0,
      approvedHealsPath: path.join(dir, 'approved-heals.json'),
    });
    expect(result).toEqual({ status: 'failed' });
    expect(json.strictReview).toMatchObject({ enabled: true, maxUnreviewedHeals: 0, unreviewedHeals: 1, exceeded: true });
    expect(html).toContain('Strict review: failed');
  });

  it('passes when the heal is approved, including auto-heals', async () => {
    const dir = project();
    const approved = path.join(dir, 'approved-heals.json');
    fs.writeFileSync(
      approved,
      JSON.stringify({
        version: 1,
        approved: [
          {
            testFile: 'tests/login.spec.ts',
            testName: 'signs in',
            originalSelector: 'getByRole("button", name="Sign in")',
            healedSelector: '#submit-new',
          },
        ],
      })
    );
    const { result, json } = await run(dir, [event()], { maxUnreviewedHeals: 0, approvedHealsPath: approved });
    expect(result).toBeUndefined();
    expect(json.strictReview).toMatchObject({ enabled: true, unreviewedHeals: 0, exceeded: false });
  });

  it('lets reporter options override the config and respects the limit boundary', async () => {
    const dir = project();
    const approved = path.join(dir, 'approved-heals.json');
    const { result } = await run(
      dir,
      [event(), event({ originalSelector: '#other', healedSelector: '#other-new', needsReview: true })],
      { maxUnreviewedHeals: 2, approvedHealsPath: approved },
      { maxUnreviewedHeals: 0 }
    );
    expect(result).toBeUndefined();
  });

  it('fails when the approved-heals file is invalid', async () => {
    const dir = project();
    const approved = path.join(dir, 'approved-heals.json');
    fs.writeFileSync(approved, '{bad');
    const { result, json } = await run(dir, [], { maxUnreviewedHeals: 5, approvedHealsPath: approved });
    expect(result).toEqual({ status: 'failed' });
    expect(json.strictReview.fileError).toMatch(/not valid JSON/);
  });
});
