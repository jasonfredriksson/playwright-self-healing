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
import { HealingEvent } from './types';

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
  events: HealingEvent[];
  generatedAt: string;
}

export class SelfHealingReporter implements Reporter {
  private allEvents: HealingEvent[] = [];
  private outputDir: string = '.healing-data/reports';
  private totalTests: number = 0;
  private testsWithHealing: Set<string> = new Set();

  onBegin(config: FullConfig, suite: Suite) {
    console.log('\n🩹 Self-Healing Reporter initialized\n');
    this.outputDir = path.join(config.rootDir, '.healing-data', 'reports');
    if (!fs.existsSync(this.outputDir)) {
      fs.mkdirSync(this.outputDir, { recursive: true });
    }
  }

  onTestBegin(test: TestCase, result: TestResult) {
    this.totalTests++;
  }

  onTestEnd(test: TestCase, result: TestResult) {
    // Extract healing events from test annotations
    const healingAnnotations = result.annotations?.filter(
      (a) => a.type === 'self-healing'
    );

    if (healingAnnotations && healingAnnotations.length > 0) {
      for (const annotation of healingAnnotations) {
        try {
          const event: HealingEvent = JSON.parse(annotation.description || '{}');
          this.allEvents.push(event);
          this.testsWithHealing.add(`${test.titlePath().join(' > ')}`);
          this.printEventToConsole(event, test);
        } catch {
          // Ignore malformed annotations
        }
      }
    }
  }

  async onEnd(result: FullResult) {
    if (this.allEvents.length === 0) {
      console.log('\n🩹 No healing events in this run.\n');
      return;
    }

    const report = this.buildReport();
    this.printSummary(report);
    this.writeJsonReport(report);
    this.writeHtmlReport(report);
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
      events: this.allEvents,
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

  private generateHtml(report: HealingReportData): string {
    const s = report.summary;

    const eventRows = report.events
      .map((e) => {
        const statusClass = !e.healed ? 'failed' : e.needsReview ? 'review' : 'healed';
        const statusText = !e.healed ? 'Failed' : e.needsReview ? 'Needs Review' : 'Healed';
        const breakdownHtml = e.scoreBreakdown
          ? `<div class="breakdown">
              <div class="bar"><span style="width:${e.scoreBreakdown.textContent * 100}%"></span> Text: ${(e.scoreBreakdown.textContent * 100).toFixed(0)}%</div>
              <div class="bar"><span style="width:${e.scoreBreakdown.tagName * 100}%"></span> Tag: ${(e.scoreBreakdown.tagName * 100).toFixed(0)}%</div>
              <div class="bar"><span style="width:${e.scoreBreakdown.attributes * 100}%"></span> Attrs: ${(e.scoreBreakdown.attributes * 100).toFixed(0)}%</div>
              <div class="bar"><span style="width:${e.scoreBreakdown.structure * 100}%"></span> Structure: ${(e.scoreBreakdown.structure * 100).toFixed(0)}%</div>
              <div class="bar"><span style="width:${e.scoreBreakdown.visualPosition * 100}%"></span> Position: ${(e.scoreBreakdown.visualPosition * 100).toFixed(0)}%</div>
              <div class="bar"><span style="width:${e.scoreBreakdown.ariaRole * 100}%"></span> ARIA: ${(e.scoreBreakdown.ariaRole * 100).toFixed(0)}%</div>
            </div>`
          : '';

        return `
          <tr class="${statusClass}">
            <td><span class="status-badge ${statusClass}">${statusText}</span></td>
            <td>${escapeHtml(e.testName)}</td>
            <td><code>${escapeHtml(e.originalSelector)}</code></td>
            <td><code>${escapeHtml(e.healedSelector || 'N/A')}</code></td>
            <td>${(e.confidence * 100).toFixed(1)}%</td>
            <td>${breakdownHtml}</td>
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
  </style>
</head>
<body>
  <div class="container">
    <h1>🩹 Self-Healing Test Report</h1>
    <p class="subtitle">Generated: ${new Date(report.generatedAt).toLocaleString()}</p>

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
        <div class="value">${(s.averageConfidence * 100).toFixed(0)}%</div>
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
        </tr>
      </thead>
      <tbody>
        ${eventRows || '<tr><td colspan="6" style="text-align:center;color:#999;">No healing events</td></tr>'}
      </tbody>
    </table>
  </div>
</body>
</html>`;
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export default SelfHealingReporter;
