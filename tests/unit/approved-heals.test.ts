import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  approveHealsFromReport,
  DEFAULT_APPROVED_HEALS_PATH,
  evaluateStrictReview,
  findUnreviewedHeals,
  healApprovalKey,
  readApprovedHeals,
  writeApprovedHeals,
} from '../../src/approved-heals';
import { createConfig, DEFAULT_CONFIG } from '../../src/config';

const dirs: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psh-approved-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

const heal = (
  originalSelector: string,
  healedSelector: string | null,
  extra: Partial<{ testFile: string; testName: string; healed: boolean; needsReview: boolean }> = {}
) => ({
  testFile: extra.testFile ?? 'tests/login.spec.ts',
  testName: extra.testName ?? 'signs in',
  originalSelector,
  healedSelector,
  healed: extra.healed ?? healedSelector !== null,
  needsReview: extra.needsReview ?? false,
});

describe('strict review config', () => {
  it('is off by default and defaults the approved-heals path', () => {
    expect(DEFAULT_CONFIG.maxUnreviewedHeals).toBeUndefined();
    expect(DEFAULT_CONFIG.approvedHealsPath).toBe(DEFAULT_APPROVED_HEALS_PATH);
    expect(DEFAULT_APPROVED_HEALS_PATH).toBe('.healing-data/approved-heals.json');
  });

  it('accepts a non-negative integer limit and a custom path', () => {
    const config = createConfig({ maxUnreviewedHeals: 0, approvedHealsPath: 'ci/approved.json' });
    expect(config.maxUnreviewedHeals).toBe(0);
    expect(config.approvedHealsPath).toBe('ci/approved.json');
  });

  it('rejects invalid limits and empty paths', () => {
    expect(() => createConfig({ maxUnreviewedHeals: -1 })).toThrow(/non-negative integer/);
    expect(() => createConfig({ maxUnreviewedHeals: 1.5 })).toThrow(/non-negative integer/);
    expect(() => createConfig({ approvedHealsPath: '' })).toThrow(/approvedHealsPath/);
  });
});

describe('approved-heals file', () => {
  it('treats a missing file as no approvals', () => {
    const result = readApprovedHeals(path.join(tempDir(), 'missing.json'));
    expect(result).toEqual({ entries: [], error: null });
  });

  it('reads the versioned format and a bare array', () => {
    const dir = tempDir();
    const entry = { testFile: 'tests/a.spec.ts', testName: 'a', originalSelector: '#a', healedSelector: '#b' };
    fs.writeFileSync(path.join(dir, 'v1.json'), JSON.stringify({ version: 1, approved: [entry] }));
    fs.writeFileSync(path.join(dir, 'array.json'), JSON.stringify([entry]));
    expect(readApprovedHeals(path.join(dir, 'v1.json')).entries).toEqual([entry]);
    expect(readApprovedHeals(path.join(dir, 'array.json')).entries).toEqual([entry]);
  });

  it('reports invalid JSON and invalid entries', () => {
    const dir = tempDir();
    fs.writeFileSync(path.join(dir, 'bad.json'), '{nope');
    fs.writeFileSync(path.join(dir, 'shape.json'), JSON.stringify({ approved: [{ testName: 'x' }] }));
    expect(readApprovedHeals(path.join(dir, 'bad.json')).error).toMatch(/not valid JSON/);
    expect(readApprovedHeals(path.join(dir, 'shape.json')).error).toMatch(/approved\[0\]/);
  });

  it('matches approvals regardless of path separators', () => {
    const a = heal('#a', '#b', { testFile: 'tests\\login.spec.ts' });
    const b = heal('#a', '#b', { testFile: './tests/login.spec.ts' });
    expect(healApprovalKey(a)).toBe(healApprovalKey(b));
  });

  it('counts auto-heals and review heals, ignores failed heals, and deduplicates retries', () => {
    const events = [
      heal('#auto', '#auto-new'),
      heal('#auto', '#auto-new'),
      heal('#review', '#review-new', { needsReview: true }),
      heal('#failed', null, { healed: false }),
      heal('#ok', '#ok-new'),
    ];
    const approved = [
      { testFile: 'tests/login.spec.ts', testName: 'signs in', originalSelector: '#ok', healedSelector: '#ok-new' },
    ];
    const unreviewed = findUnreviewedHeals(events, approved);
    expect(unreviewed.map((e) => e.originalSelector)).toEqual(['#auto', '#review']);
  });

  it('does not treat a different replacement as approved', () => {
    const approved = [
      { testFile: 'tests/login.spec.ts', testName: 'signs in', originalSelector: '#a', healedSelector: '#b' },
    ];
    expect(findUnreviewedHeals([heal('#a', '#c')], approved)).toHaveLength(1);
  });
});

describe('evaluateStrictReview', () => {
  it('exceeds the limit only when the count is greater', () => {
    const dir = tempDir();
    const approvedHealsPath = path.join(dir, 'approved-heals.json');
    const events = [heal('#a', '#b'), heal('#c', '#d')];
    expect(evaluateStrictReview({ events, maxUnreviewedHeals: 2, approvedHealsPath }).exceeded).toBe(false);
    const strict = evaluateStrictReview({ events, maxUnreviewedHeals: 1, approvedHealsPath });
    expect(strict.exceeded).toBe(true);
    expect(strict.count).toBe(2);
    expect(strict.message).toContain('[PSH strict review] 2 unreviewed heals exceed maxUnreviewedHeals=1');
    expect(strict.message).toContain('"#a" -> "#b"');
    expect(strict.message).toContain('npx self-healing-approve');
  });

  it('fails closed when the approved-heals file is invalid', () => {
    const dir = tempDir();
    const approvedHealsPath = path.join(dir, 'approved-heals.json');
    fs.writeFileSync(approvedHealsPath, 'not json');
    const result = evaluateStrictReview({ events: [], maxUnreviewedHeals: 10, approvedHealsPath });
    expect(result.exceeded).toBe(true);
    expect(result.message).toMatch(/not valid JSON/);
  });
});

describe('approveHealsFromReport', () => {
  function writeReport(dir: string, events: unknown[]): string {
    const reportPath = path.join(dir, 'healing-report.json');
    fs.writeFileSync(reportPath, JSON.stringify({ summary: {}, events }));
    return reportPath;
  }

  it('adds applied heals from the report, keeps earlier approvals, and skips duplicates', () => {
    const dir = tempDir();
    const approvedPath = path.join(dir, 'nested', 'approved-heals.json');
    writeApprovedHeals(approvedPath, [
      { testFile: 'tests/old.spec.ts', testName: 'old', originalSelector: '#o', healedSelector: '#n' },
    ]);
    const reportPath = writeReport(dir, [
      heal('#a', '#b'),
      heal('#a', '#b'),
      heal('#r', '#s', { needsReview: true }),
      heal('#f', null, { healed: false }),
    ]);

    const dry = approveHealsFromReport({ reportPath, approvedPath, dryRun: true });
    expect(dry.added).toHaveLength(2);
    expect(readApprovedHeals(approvedPath).entries).toHaveLength(1);

    const result = approveHealsFromReport({ reportPath, approvedPath });
    expect(result.added.map((e) => e.originalSelector)).toEqual(['#a', '#r']);
    expect(result.added[0].approvedAt).toBeTruthy();
    expect(result.total).toBe(3);
    const written = JSON.parse(fs.readFileSync(approvedPath, 'utf8'));
    expect(written.version).toBe(1);
    expect(written.approved).toHaveLength(3);
    expect(written.approved[1]).not.toHaveProperty('explanation');

    expect(approveHealsFromReport({ reportPath, approvedPath }).added).toHaveLength(0);
    const events = [heal('#a', '#b'), heal('#r', '#s', { needsReview: true })];
    expect(evaluateStrictReview({ events, maxUnreviewedHeals: 0, approvedHealsPath: approvedPath }).exceeded).toBe(false);
  });

  it('fails clearly when the report is missing and refuses to overwrite an invalid approved file', () => {
    const dir = tempDir();
    expect(() =>
      approveHealsFromReport({ reportPath: path.join(dir, 'none.json'), approvedPath: path.join(dir, 'a.json') })
    ).toThrow(/Healing report not found/);

    const reportPath = writeReport(dir, [heal('#a', '#b')]);
    const approvedPath = path.join(dir, 'a.json');
    fs.writeFileSync(approvedPath, '{broken');
    expect(() => approveHealsFromReport({ reportPath, approvedPath })).toThrow(/Refusing to overwrite/);
    expect(fs.readFileSync(approvedPath, 'utf8')).toBe('{broken');
  });
});
