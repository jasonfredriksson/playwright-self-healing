import { describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SelfHealingReporter, escapeHtml } from '../../src/reporter';

describe('SelfHealingReporter', () => {
  it('escapes HTML and single quotes', () => {
    expect(escapeHtml(`<img src='x' onerror="alert(1)">`)).toBe(
      '&lt;img src=&#39;x&#39; onerror=&quot;alert(1)&quot;&gt;'
    );
  });

  it('writes empty reports so stale files from earlier runs are replaced', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psh-report-'));
    const reporter = new SelfHealingReporter({ outputDir: dir, dbPath: path.join(dir, 'snapshots.db') });
    reporter.onBegin({ rootDir: dir } as any, {} as any);
    await reporter.onEnd({} as any);

    const json = JSON.parse(fs.readFileSync(path.join(dir, 'healing-report.json'), 'utf8'));
    const html = fs.readFileSync(path.join(dir, 'healing-report.html'), 'utf8');
    expect(json.summary.totalHealEvents).toBe(0);
    expect(html).toContain('No healing events');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('counts a retried test once and includes the explanation in HTML', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psh-report-'));
    const reporter = new SelfHealingReporter({ outputDir: dir, dbPath: path.join(dir, 'snapshots.db') });
    reporter.onBegin({ rootDir: dir } as any, {} as any);

    const test = {
      id: 'login-1',
      titlePath: () => ['Login', 'should log in'],
    };
    reporter.onTestBegin(test as any, {} as any);
    reporter.onTestBegin(test as any, {} as any);
    reporter.onTestEnd(test as any, {
      annotations: [
        {
          type: 'self-healing',
          description: JSON.stringify({
            testFile: 'login.spec.ts',
            testName: 'should log in',
            originalSelector: '#old',
            healedSelector: '#new',
            confidence: 0.88,
            needsReview: false,
            healed: true,
            explanation: 'ID changed from old to new',
            scoreBreakdown: {
              textContent: 1,
              tagName: 1,
              attributes: 0.5,
              structure: 1,
              visualPosition: 1,
              ariaRole: 0.5,
              weighted: 0.88,
            },
            timestamp: new Date().toISOString(),
          }),
        },
      ],
    } as any);

    await reporter.onEnd({} as any);
    const json = JSON.parse(fs.readFileSync(path.join(dir, 'healing-report.json'), 'utf8'));
    const html = fs.readFileSync(path.join(dir, 'healing-report.html'), 'utf8');
    expect(json.summary.totalTests).toBe(1);
    expect(html).toContain('ID changed from old to new');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
