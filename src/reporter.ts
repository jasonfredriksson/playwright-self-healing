/**
 * Self-Healing Reporter — a custom Playwright reporter that surfaces
 * all healing events alongside normal test results.
 *
 * Produces:
 * 1. Console output during test runs (healed/review/failed indicators)
 * 2. A JSON healing report file
 * 3. An HTML healing dashboard
 *
 * Integrates with Playwright's built-in reporting system.
 */

import * as fs from 'fs';
import * as path from 'path';
import type {
  Reporter,
  FullConfig,
  Suite,
  TestCase,
  TestResult,
  FullResult,
} from '@playwright/test/reporter';
import { HealingEvent, ScoreBreakdown } from './types';
import { writeRunId } from './run-id';
import { HealingConfig } from './config';
import {
  DEFAULT_APPROVED_HEALS_PATH,
  evaluateStrictReview,
  StrictReviewResult,
} from './approved-heals';
import { buildSuggestedPatch, SuggestedPatch } from './patch-suggestions';

/** A healing event as written to the report, with its suggested page-object patch. */
export interface ReportedHealingEvent extends HealingEvent {
  suggestedPatch?: SuggestedPatch;
}

/** Strict-review outcome recorded in the JSON report. */
export interface StrictReviewSummary {
  enabled: boolean;
  maxUnreviewedHeals: number | null;
  approvedHealsPath: string;
  unreviewedHeals: number;
  exceeded: boolean;
  fileError: string | null;
  unreviewed: Array<{
    testFile: string;
    testName: string;
    originalSelector: string;
    healedSelector: string | null;
  }>;
}

interface HealingReportData {
  summary: {
    totalTests: number;
    testsWithHealing: number;
    totalHealEvents: number;
    successfulHeals: number;
    reviewNeeded: number;
    failedHeals: number;
    averageConfidence: number;
  };
  events: ReportedHealingEvent[];
  strictReview?: StrictReviewSummary;
  generatedAt: string;
}

export interface SelfHealingReporterOptions {
  outputDir?: string;
  dbPath?: string;
  /**
   * Strict CI limit on heals that are not in the approved-heals file.
   * Overrides `healingConfig.maxUnreviewedHeals`. Undefined uses the config value.
   */
  maxUnreviewedHeals?: number;
  /**
   * Approved-heals file. Overrides `healingConfig.approvedHealsPath`.
   * Default `.healing-data/approved-heals.json`, relative to the working directory.
   */
  approvedHealsPath?: string;
  /**
   * Directory searched for page-object locator declarations when building
   * suggested patches. Default: the directory of the Playwright config file.
   */
  sourceRoot?: string;
  /** Set false to skip suggested page-object patches in the reports. Default true. */
  suggestPatches?: boolean;
}

export class SelfHealingReporter implements Reporter {
  private allEvents: HealingEvent[] = [];
  private outputDir: string = '.healing-data/reports';
  private dbPath: string = '.healing-data/snapshots.db';
  private totalTests: number = 0;
  private seenTests: Set<string> = new Set();
  private testsWithHealing: Set<string> = new Set();
  private options: SelfHealingReporterOptions;
  private rootDir: string = process.cwd();
  private configStrict: { maxUnreviewedHeals?: number; approvedHealsPath?: string } = {};

  constructor(options: SelfHealingReporterOptions = {}) {
    this.options = options;
    if (options.outputDir) this.outputDir = options.outputDir;
    if (options.dbPath) this.dbPath = options.dbPath;
  }

  onBegin(config: FullConfig, _suite: Suite) {
    console.log('\n🩹 Self-Healing Reporter initialized\n');
    this.rootDir = config.configFile ? path.dirname(config.configFile) : config.rootDir || process.cwd();
    this.configStrict = readStrictOptionsFromConfig(config);
    if (!path.isAbsolute(this.outputDir)) {
      this.outputDir = path.join(config.rootDir, this.outputDir);
    }
    if (!fs.existsSync(this.outputDir)) {
      fs.mkdirSync(this.outputDir, { recursive: true });
    }
    const dbPath = path.isAbsolute(this.dbPath) ? this.dbPath : path.join(config.rootDir, this.dbPath);
    writeRunId(dbPath);
  }

  onTestBegin(test: TestCase, _result: TestResult) {
    const id = test.id || test.titlePath().join(' > ');
    if (!this.seenTests.has(id)) {
      this.seenTests.add(id);
      this.totalTests++;
    }
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const healingAnnotations = result.annotations?.filter(
      (a) => a.type === 'self-healing'
    );

    if (healingAnnotations && healingAnnotations.length > 0) {
      for (const annotation of healingAnnotations) {
        const event = parseHealingEvent(annotation.description);
        if (!event) continue;
        this.allEvents.push(event);
        this.testsWithHealing.add(`${test.titlePath().join(' > ')}`);
        this.printEventToConsole(event, test);
      }
    }
  }

  async onEnd(_result: FullResult): Promise<{ status?: FullResult['status'] } | void> {
    const report = this.buildReport();
    const strict = this.runStrictReview(report);
    this.printSummary(report);
    this.writeJsonReport(report);
    this.writeHtmlReport(report);

    if (this.allEvents.length === 0) {
      console.log('\n🩹 No healing events in this run.\n');
    }

    if (strict) {
      if (strict.exceeded) {
        console.error('\n' + strict.message + '\n');
        return { status: 'failed' };
      }
      console.log('\n' + strict.message + '\n');
    }
  }

  private resolveStrictOptions(): { max: number | undefined; approvedPath: string } {
    const max =
      this.options.maxUnreviewedHeals !== undefined
        ? this.options.maxUnreviewedHeals
        : this.configStrict.maxUnreviewedHeals;
    const approvedPath =
      this.options.approvedHealsPath ??
      this.configStrict.approvedHealsPath ??
      DEFAULT_APPROVED_HEALS_PATH;
    return { max, approvedPath };
  }

  private runStrictReview(report: HealingReportData): StrictReviewResult | null {
    const { max, approvedPath } = this.resolveStrictOptions();
    const disabled: StrictReviewSummary = {
      enabled: false,
      maxUnreviewedHeals: null,
      approvedHealsPath: approvedPath,
      unreviewedHeals: 0,
      exceeded: false,
      fileError: null,
      unreviewed: [],
    };
    if (max === undefined || max === null) {
      report.strictReview = disabled;
      return null;
    }
    if (typeof max !== 'number' || !Number.isInteger(max) || max < 0) {
      const message = `[PSH strict review] maxUnreviewedHeals must be a non-negative integer, received ${String(max)}.`;
      report.strictReview = { ...disabled, enabled: true, exceeded: true, fileError: message };
      return {
        enabled: true,
        maxUnreviewedHeals: max,
        approvedHealsPath: approvedPath,
        unreviewed: [],
        count: 0,
        exceeded: true,
        fileError: message,
        message,
      };
    }

    const result = evaluateStrictReview({
      events: this.allEvents,
      maxUnreviewedHeals: max,
      approvedHealsPath: approvedPath,
      cwd: process.cwd(),
      reportPath: path.join(this.outputDir, 'healing-report.html'),
    });
    report.strictReview = {
      enabled: true,
      maxUnreviewedHeals: max,
      approvedHealsPath: approvedPath,
      unreviewedHeals: result.count,
      exceeded: result.exceeded,
      fileError: result.fileError,
      unreviewed: result.unreviewed.map((heal) => ({
        testFile: heal.testFile,
        testName: heal.testName,
        originalSelector: heal.originalSelector,
        healedSelector: heal.healedSelector,
      })),
    };
    return result;
  }

  private printEventToConsole(event: HealingEvent, test: TestCase): void {
    const testTitle = test.titlePath().join(' > ');
    const icon = !event.healed ? '❌' : event.needsReview ? '⚠️' : '✅';
    const status = !event.healed ? 'NOT HEALED' : event.needsReview ? 'NEEDS REVIEW' : 'HEALED';

    console.log(
      `  ${icon} [${status}] ${testTitle}\n` +
      `     "${event.originalSelector}" → "${event.healedSelector || 'N/A'}" ` +
      `(${(event.confidence * 100).toFixed(1)}% confidence)`
    );
  }

  private buildReport(): HealingReportData {
    const sourceRoot = this.options.sourceRoot
      ? path.resolve(process.cwd(), this.options.sourceRoot)
      : this.rootDir;
    const skipPatches = this.options.suggestPatches === false;
    const events: ReportedHealingEvent[] = this.allEvents.map((event) => {
      if (skipPatches) return { ...event };
      try {
        return { ...event, suggestedPatch: buildSuggestedPatch(event, sourceRoot) };
      } catch (error) {
        return {
          ...event,
          suggestedPatch: {
            oldLocator: event.originalSelector,
            newLocator: event.healedSelector,
            file: null,
            line: null,
            located: false,
            diff: '',
            suggestion: `Could not build a suggested patch: ${(error as Error).message}`,
          },
        };
      }
    });

    const successful = this.allEvents.filter((e) => e.healed && !e.needsReview).length;
    const review = this.allEvents.filter((e) => e.needsReview).length;
    const failed = this.allEvents.filter((e) => !e.healed).length;
    const avgConfidence =
      this.allEvents.length > 0
        ? this.allEvents.reduce((sum, e) => sum + e.confidence, 0) / this.allEvents.length
        : 0;

    return {
      summary: {
        totalTests: this.totalTests,
        testsWithHealing: this.testsWithHealing.size,
        totalHealEvents: this.allEvents.length,
        successfulHeals: successful,
        reviewNeeded: review,
        failedHeals: failed,
        averageConfidence: Math.round(avgConfidence * 1000) / 1000,
      },
      events,
      generatedAt: new Date().toISOString(),
    };
  }

  private printSummary(report: HealingReportData): void {
    const s = report.summary;
    console.log('\n' + '═'.repeat(60));
    console.log('🩹 SELF-HEALING REPORT');
    console.log('═'.repeat(60));
    console.log(`  Tests run:          ${s.totalTests}`);
    console.log(`  Tests with healing: ${s.testsWithHealing}`);
    console.log(`  Total heal events:  ${s.totalHealEvents}`);
    console.log(`  ✅ Successful:      ${s.successfulHeals}`);
    console.log(`  ⚠️  Needs review:    ${s.reviewNeeded}`);
    console.log(`  ❌ Failed:          ${s.failedHeals}`);
    console.log(`  Avg confidence:     ${(s.averageConfidence * 100).toFixed(1)}%`);
    console.log('═'.repeat(60));

    if (s.reviewNeeded > 0) {
      console.log('\n⚠️  The following heals need manual review:');
      this.allEvents
        .filter((e) => e.needsReview)
        .forEach((e) => {
          console.log(`  - ${e.testFile} > ${e.testName}`);
          console.log(`    "${e.originalSelector}" → "${e.healedSelector}"`);
          console.log(`    Confidence: ${(e.confidence * 100).toFixed(1)}%`);
        });
    }

    console.log(
      `\n📄 Full report: ${path.join(this.outputDir, 'healing-report.html')}\n`
    );
  }

  private writeJsonReport(report: HealingReportData): void {
    const filePath = path.join(this.outputDir, 'healing-report.json');
    fs.writeFileSync(filePath, JSON.stringify(report, null, 2));
  }

  private writeHtmlReport(report: HealingReportData): void {
    const filePath = path.join(this.outputDir, 'healing-report.html');
    const html = this.generateHtml(report);
    fs.writeFileSync(filePath, html);
  }

  generateHtml(report: HealingReportData): string {
    const s = report.summary;

    const eventRows = report.events
      .map((e) => {
        const statusClass = !e.healed ? 'failed' : e.needsReview ? 'review' : 'healed';
        const statusText = !e.healed ? 'Failed' : e.needsReview ? 'Needs Review' : 'Healed';
        const breakdownHtml = e.scoreBreakdown
          ? `<div class="breakdown">
              ${breakdownBar('Text', e.scoreBreakdown.textContent)}
              ${breakdownBar('Tag', e.scoreBreakdown.tagName)}
              ${breakdownBar('Attrs', e.scoreBreakdown.attributes)}
              ${breakdownBar('Structure', e.scoreBreakdown.structure)}
              ${breakdownBar('Position', e.scoreBreakdown.visualPosition)}
              ${breakdownBar('ARIA', e.scoreBreakdown.ariaRole)}
            </div>`
          : '';

        return `
          <tr class="${statusClass}">
            <td><span class="status-badge ${statusClass}">${statusText}</span></td>
            <td>${escapeHtml(e.testName)}</td>
            <td><code>${escapeHtml(e.originalSelector)}</code></td>
            <td><code>${escapeHtml(e.healedSelector || 'N/A')}</code></td>
            <td>${clampPercent(e.confidence * 100).toFixed(1)}%</td>
            <td>${breakdownHtml}<pre class="explanation">${escapeHtml(e.explanation || '')}</pre></td>
            <td>${patchHtml(e.suggestedPatch)}</td>
          </tr>`;
      })
      .join('\n');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Self-Healing Test Report</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f5f5f5; color: #333; padding: 24px; }
    .container { max-width: 1200px; margin: 0 auto; }
    h1 { font-size: 24px; margin-bottom: 8px; }
    .subtitle { color: #666; margin-bottom: 24px; }
    .summary-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 16px; margin-bottom: 32px; }
    .summary-card { background: white; border-radius: 8px; padding: 20px; box-shadow: 0 1px 3px rgba(0,0,0,0.1); text-align: center; }
    .summary-card .value { font-size: 32px; font-weight: 700; }
    .summary-card .label { font-size: 13px; color: #666; margin-top: 4px; }
    .summary-card.success .value { color: #16a34a; }
    .summary-card.warning .value { color: #d97706; }
    .summary-card.danger .value { color: #dc2626; }
    table { width: 100%; border-collapse: collapse; background: white; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.1); }
    th { background: #f8f8f8; padding: 12px 16px; text-align: left; font-size: 13px; font-weight: 600; color: #555; border-bottom: 2px solid #eee; }
    td { padding: 12px 16px; border-bottom: 1px solid #eee; font-size: 14px; vertical-align: top; }
    tr:last-child td { border-bottom: none; }
    code { background: #f0f0f0; padding: 2px 6px; border-radius: 3px; font-size: 12px; }
    .status-badge { display: inline-block; padding: 3px 10px; border-radius: 12px; font-size: 12px; font-weight: 600; }
    .status-badge.healed { background: #dcfce7; color: #16a34a; }
    .status-badge.review { background: #fef3c7; color: #d97706; }
    .status-badge.failed { background: #fee2e2; color: #dc2626; }
    .breakdown { font-size: 12px; }
    .bar { margin: 2px 0; display: flex; align-items: center; gap: 8px; }
    .bar span { display: inline-block; height: 8px; background: #3b82f6; border-radius: 4px; min-width: 2px; }
    .explanation { white-space: pre-wrap; font-size: 12px; color: #555; margin-top: 8px; }
    .patch { font-size: 12px; min-width: 260px; }
    .patch .loc { color: #555; margin-bottom: 4px; }
    .patch pre { background: #f6f8fa; border: 1px solid #e5e7eb; border-radius: 4px; padding: 8px; font-size: 12px; white-space: pre; overflow-x: auto; margin-top: 4px; }
    .patch pre .del { display: block; background: #fee2e2; color: #991b1b; }
    .patch pre .add { display: block; background: #dcfce7; color: #166534; }
    .strict { border-radius: 8px; padding: 12px 16px; margin-bottom: 24px; background: white; box-shadow: 0 1px 3px rgba(0,0,0,0.1); font-size: 14px; }
    .strict.exceeded { border-left: 4px solid #dc2626; }
    .strict.ok { border-left: 4px solid #16a34a; }
    .strict pre { white-space: pre-wrap; margin-top: 6px; font-size: 12px; }
  </style>
</head>
<body>
  <div class="container">
    <h1>🩹 Self-Healing Test Report</h1>
    <p class="subtitle">Generated: ${escapeHtml(new Date(report.generatedAt).toLocaleString())}</p>
${strictReviewHtml(report.strictReview)}

    <div class="summary-grid">
      <div class="summary-card">
        <div class="value">${s.totalTests}</div>
        <div class="label">Total Tests</div>
      </div>
      <div class="summary-card">
        <div class="value">${s.testsWithHealing}</div>
        <div class="label">Tests with Healing</div>
      </div>
      <div class="summary-card success">
        <div class="value">${s.successfulHeals}</div>
        <div class="label">Successful Heals</div>
      </div>
      <div class="summary-card warning">
        <div class="value">${s.reviewNeeded}</div>
        <div class="label">Needs Review</div>
      </div>
      <div class="summary-card danger">
        <div class="value">${s.failedHeals}</div>
        <div class="label">Failed Heals</div>
      </div>
      <div class="summary-card">
        <div class="value">${clampPercent(s.averageConfidence * 100).toFixed(0)}%</div>
        <div class="label">Avg Confidence</div>
      </div>
    </div>

    <table>
      <thead>
        <tr>
          <th>Status</th>
          <th>Test</th>
          <th>Original Selector</th>
          <th>Healed Selector</th>
          <th>Confidence</th>
          <th>Score Breakdown</th>
          <th>Suggested Page-Object Patch</th>
        </tr>
      </thead>
      <tbody>
        ${eventRows || '<tr><td colspan="7" style="text-align:center;color:#999;">No healing events</td></tr>'}
      </tbody>
    </table>
  </div>
</body>
</html>`;
  }
}

function patchHtml(patch: SuggestedPatch | undefined): string {
  if (!patch) return '';
  const location =
    patch.located && patch.file
      ? `<div class="loc">${escapeHtml(patch.file)}${patch.line ? ':' + patch.line : ''}</div>`
      : '';
  const others =
    patch.otherLocations && patch.otherLocations.length > 0
      ? `<div class="loc">Also declared at: ${patch.otherLocations
          .map((o) => escapeHtml(`${o.file}:${o.line}`))
          .join(', ')}</div>`
      : '';
  const diff = patch.diff
    ? `<pre>${patch.diff
        .split('\n')
        .map((line) => {
          const escaped = escapeHtml(line);
          if (line.startsWith('-') && !line.startsWith('---')) return `<span class="del">${escaped}</span>`;
          if (line.startsWith('+') && !line.startsWith('+++')) return `<span class="add">${escaped}</span>`;
          return escaped;
        })
        .join('\n')}</pre>`
    : '';
  return `<div class="patch">
      <div><strong>Old:</strong> <code>${escapeHtml(patch.oldLocator)}</code></div>
      <div><strong>New:</strong> <code>${escapeHtml(patch.newLocator ?? 'N/A')}</code></div>
      ${location}${others}
      <div class="loc">${escapeHtml(patch.suggestion)}</div>
      ${diff}
    </div>`;
}

function strictReviewHtml(strict: StrictReviewSummary | undefined): string {
  if (!strict || !strict.enabled) return '';
  const cls = strict.exceeded ? 'exceeded' : 'ok';
  const title = strict.exceeded ? 'Strict review: failed' : 'Strict review: passed';
  const detail = strict.fileError
    ? strict.fileError
    : `${strict.unreviewedHeals} unreviewed heal(s), limit maxUnreviewedHeals=${strict.maxUnreviewedHeals}. Approved heals file: ${strict.approvedHealsPath}`;
  const list = strict.unreviewed.length
    ? `<pre>${strict.unreviewed
        .map((h) =>
          escapeHtml(`${h.testFile} > ${h.testName}: "${h.originalSelector}" -> "${h.healedSelector ?? 'N/A'}"`)
        )
        .join('\n')}</pre>`
    : '';
  return `<div class="strict ${cls}"><strong>${title}</strong><div>${escapeHtml(detail)}</div>${list}</div>`;
}

/**
 * Reads strict-review settings from `use.healingConfig` in the Playwright config.
 * When projects disagree, the strictest (lowest) limit wins.
 */
function readStrictOptionsFromConfig(config: FullConfig): {
  maxUnreviewedHeals?: number;
  approvedHealsPath?: string;
} {
  const candidates: Array<Partial<HealingConfig> | undefined> = [];
  const rootUse = (config as unknown as { use?: { healingConfig?: Partial<HealingConfig> } }).use;
  if (rootUse?.healingConfig) candidates.push(rootUse.healingConfig);
  for (const project of config.projects ?? []) {
    const use = project.use as { healingConfig?: Partial<HealingConfig> } | undefined;
    if (use?.healingConfig) candidates.push(use.healingConfig);
  }

  const result: { maxUnreviewedHeals?: number; approvedHealsPath?: string } = {};
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate.maxUnreviewedHeals !== undefined && candidate.maxUnreviewedHeals !== null) {
      result.maxUnreviewedHeals =
        result.maxUnreviewedHeals === undefined
          ? candidate.maxUnreviewedHeals
          : Math.min(result.maxUnreviewedHeals, candidate.maxUnreviewedHeals);
    }
    if (candidate.approvedHealsPath && result.approvedHealsPath === undefined) {
      result.approvedHealsPath = candidate.approvedHealsPath;
    }
  }
  return result;
}

function parseHealingEvent(description: string | undefined): HealingEvent | null {
  if (!description) return null;
  try {
    const parsed = JSON.parse(description) as Partial<HealingEvent>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.originalSelector !== 'string' || typeof parsed.testName !== 'string') {
      return null;
    }
    return {
      testFile: String(parsed.testFile || ''),
      testName: parsed.testName,
      originalSelector: parsed.originalSelector,
      healedSelector: parsed.healedSelector ?? null,
      confidence: clampUnit(parsed.confidence),
      needsReview: Boolean(parsed.needsReview),
      healed: Boolean(parsed.healed),
      explanation: String(parsed.explanation || ''),
      scoreBreakdown: sanitizeBreakdown(parsed.scoreBreakdown),
      timestamp: String(parsed.timestamp || new Date().toISOString()),
    };
  } catch {
    return null;
  }
}

function sanitizeBreakdown(value: ScoreBreakdown | null | undefined): ScoreBreakdown | null {
  if (!value || typeof value !== 'object') return null;
  return {
    textContent: clampUnit(value.textContent),
    tagName: clampUnit(value.tagName),
    attributes: clampUnit(value.attributes),
    structure: clampUnit(value.structure),
    visualPosition: clampUnit(value.visualPosition),
    ariaRole: clampUnit(value.ariaRole),
    weighted: clampUnit(value.weighted),
  };
}

function breakdownBar(label: string, value: number): string {
  const percent = clampPercent(value * 100);
  return `<div class="bar"><span style="width:${percent}%"></span> ${label}: ${percent.toFixed(0)}%</div>`;
}

function clampUnit(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

function clampPercent(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.min(100, Math.max(0, n));
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export default SelfHealingReporter;
