/**
 * Approved heals for strict CI review.
 *
 * `maxUnreviewedHeals` counts every applied heal (auto-heals above
 * `confidenceThreshold` included) that is not listed in the approved-heals
 * file. When the count exceeds the limit, the reporter fails the run.
 *
 * Approved-heals file format (JSON):
 *
 *   {
 *     "version": 1,
 *     "approved": [
 *       {
 *         "testFile": "tests/login.spec.ts",
 *         "testName": "signs in",
 *         "originalSelector": "#old",
 *         "healedSelector": "#new",
 *         "approvedAt": "2026-12-29T10:00:00.000Z"
 *       }
 *     ]
 *   }
 *
 * A bare JSON array of the same entries is accepted too. `approvedAt` is
 * optional and informational. `testFile` is matched with forward slashes,
 * relative to the working directory, the same way reports record it.
 */

import * as fs from 'fs';
import * as path from 'path';

export const DEFAULT_APPROVED_HEALS_PATH = '.healing-data/approved-heals.json';
export const DEFAULT_REPORT_PATH = '.healing-data/reports/healing-report.json';

export interface ApprovedHeal {
  testFile: string;
  testName: string;
  originalSelector: string;
  healedSelector: string;
  approvedAt?: string;
}

/** The subset of a healing event the approval check needs. */
export interface HealLike {
  testFile: string;
  testName: string;
  originalSelector: string;
  healedSelector: string | null;
  healed: boolean;
}

function normalizeTestFile(testFile: string): string {
  return String(testFile || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '');
}

/** Stable identity of a heal: where it happened and which replacement was applied. */
export function healApprovalKey(heal: {
  testFile: string;
  testName: string;
  originalSelector: string;
  healedSelector: string | null;
}): string {
  return JSON.stringify([
    normalizeTestFile(heal.testFile),
    heal.testName,
    heal.originalSelector,
    heal.healedSelector ?? null,
  ]);
}

function isAppliedHeal(heal: HealLike): boolean {
  return heal.healed === true && typeof heal.healedSelector === 'string' && heal.healedSelector.length > 0;
}

function toEntry(value: unknown): ApprovedHeal | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (
    typeof v.testName !== 'string' ||
    typeof v.originalSelector !== 'string' ||
    typeof v.healedSelector !== 'string'
  ) {
    return null;
  }
  const entry: ApprovedHeal = {
    testFile: typeof v.testFile === 'string' ? v.testFile : '',
    testName: v.testName,
    originalSelector: v.originalSelector,
    healedSelector: v.healedSelector,
  };
  if (typeof v.approvedAt === 'string') entry.approvedAt = v.approvedAt;
  return entry;
}

/**
 * Reads the approved-heals file. A missing file means nothing is approved.
 * Invalid JSON or an unexpected shape returns an `error` message.
 */
export function readApprovedHeals(filePath: string): { entries: ApprovedHeal[]; error: string | null } {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { entries: [], error: null };
    }
    return { entries: [], error: `Could not read ${filePath}: ${(error as Error).message}` };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ''));
  } catch {
    return { entries: [], error: `${filePath} is not valid JSON.` };
  }

  let list: unknown;
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { approved?: unknown }).approved)) {
    list = (parsed as { approved: unknown[] }).approved;
  } else {
    return {
      entries: [],
      error: `${filePath} must be { "version": 1, "approved": [...] } or an array of approved heals.`,
    };
  }

  const entries: ApprovedHeal[] = [];
  for (const [index, item] of (list as unknown[]).entries()) {
    const entry = toEntry(item);
    if (!entry) {
      return {
        entries: [],
        error: `${filePath}: approved[${index}] must have string testName, originalSelector and healedSelector.`,
      };
    }
    entries.push(entry);
  }
  return { entries, error: null };
}

export function isHealApproved(heal: HealLike, entries: ApprovedHeal[]): boolean {
  if (!isAppliedHeal(heal)) return false;
  const key = healApprovalKey(heal);
  return entries.some((entry) => healApprovalKey(entry) === key);
}

/**
 * Applied heals that are not in the approved list. Identical heals (same test,
 * same old and new locator) are counted once, so retries do not inflate it.
 */
export function findUnreviewedHeals<T extends HealLike>(events: T[], entries: ApprovedHeal[]): T[] {
  const approved = new Set(entries.map((entry) => healApprovalKey(entry)));
  const seen = new Set<string>();
  const result: T[] = [];
  for (const event of events) {
    if (!isAppliedHeal(event)) continue;
    const key = healApprovalKey(event);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!approved.has(key)) result.push(event);
  }
  return result;
}

export function writeApprovedHeals(filePath: string, entries: ApprovedHeal[]): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const approved = entries.map((entry) => ({
    testFile: normalizeTestFile(entry.testFile),
    testName: entry.testName,
    originalSelector: entry.originalSelector,
    healedSelector: entry.healedSelector,
    ...(entry.approvedAt ? { approvedAt: entry.approvedAt } : {}),
  }));
  fs.writeFileSync(filePath, JSON.stringify({ version: 1, approved }, null, 2) + '\n');
}

export interface ApproveFromReportResult {
  /** Entries newly added (or that would be added, with dryRun). */
  added: ApprovedHeal[];
  /** Total entries in the approved file after the merge. */
  total: number;
  /** Applied heals found in the report, after deduplication. */
  reportHeals: number;
  approvedPath: string;
  reportPath: string;
  dryRun: boolean;
}

/**
 * Approves every applied heal in a healing report by merging it into the
 * approved-heals file. Existing approvals are kept; duplicates are skipped.
 */
export function approveHealsFromReport(options: {
  reportPath: string;
  approvedPath: string;
  dryRun?: boolean;
}): ApproveFromReportResult {
  const { reportPath, approvedPath } = options;
  const dryRun = Boolean(options.dryRun);

  let raw: string;
  try {
    raw = fs.readFileSync(reportPath, 'utf8');
  } catch {
    throw new Error(
      `Healing report not found at ${reportPath}. Run your tests with the PSH reporter first.`
    );
  }

  let report: { events?: unknown };
  try {
    report = JSON.parse(raw.replace(/^\uFEFF/, '')) as { events?: unknown };
  } catch {
    throw new Error(`Healing report at ${reportPath} is not valid JSON.`);
  }
  if (!report || typeof report !== 'object' || !Array.isArray(report.events)) {
    throw new Error(`Healing report at ${reportPath} has no "events" array.`);
  }

  const existing = readApprovedHeals(approvedPath);
  if (existing.error) {
    throw new Error(`Refusing to overwrite the approved-heals file: ${existing.error}`);
  }

  const known = new Set(existing.entries.map((entry) => healApprovalKey(entry)));
  const reportKeys = new Set<string>();
  const added: ApprovedHeal[] = [];
  const now = new Date().toISOString();

  for (const item of report.events as unknown[]) {
    if (!item || typeof item !== 'object') continue;
    const event = item as Record<string, unknown>;
    if (event.healed !== true || typeof event.healedSelector !== 'string' || !event.healedSelector) continue;
    if (typeof event.originalSelector !== 'string' || typeof event.testName !== 'string') continue;
    const entry: ApprovedHeal = {
      testFile: normalizeTestFile(typeof event.testFile === 'string' ? event.testFile : ''),
      testName: event.testName,
      originalSelector: event.originalSelector,
      healedSelector: event.healedSelector,
    };
    const key = healApprovalKey(entry);
    reportKeys.add(key);
    if (known.has(key)) continue;
    known.add(key);
    added.push({ ...entry, approvedAt: now });
  }

  const merged = [...existing.entries, ...added];
  if (!dryRun && added.length > 0) {
    writeApprovedHeals(approvedPath, merged);
  }

  return {
    added,
    total: merged.length,
    reportHeals: reportKeys.size,
    approvedPath,
    reportPath,
    dryRun,
  };
}

export interface StrictReviewResult {
  enabled: boolean;
  maxUnreviewedHeals: number;
  approvedHealsPath: string;
  unreviewed: HealLike[];
  count: number;
  exceeded: boolean;
  fileError: string | null;
  message: string;
}

/** Counts unreviewed heals and decides whether the strict limit is exceeded. */
export function evaluateStrictReview(options: {
  events: HealLike[];
  maxUnreviewedHeals: number;
  approvedHealsPath: string;
  cwd?: string;
  reportPath?: string;
}): StrictReviewResult {
  const cwd = options.cwd ?? process.cwd();
  const resolved = path.isAbsolute(options.approvedHealsPath)
    ? options.approvedHealsPath
    : path.resolve(cwd, options.approvedHealsPath);
  const { entries, error } = readApprovedHeals(resolved);
  const unreviewed = findUnreviewedHeals(options.events, entries);
  const count = unreviewed.length;
  const limit = options.maxUnreviewedHeals;
  const reportHint = options.reportPath ?? DEFAULT_REPORT_PATH.replace(/\.json$/, '.html');

  let exceeded: boolean;
  let message: string;
  if (error) {
    exceeded = true;
    message =
      `[PSH strict review] Cannot check unreviewed heals: ${error} ` +
      `Fix the file or delete it, then run "npx self-healing-approve" to rebuild it from the last report.`;
  } else {
    exceeded = count > limit;
    const header = exceeded
      ? `[PSH strict review] ${count} unreviewed heal${count === 1 ? '' : 's'} exceed${count === 1 ? 's' : ''} maxUnreviewedHeals=${limit}.`
      : `[PSH strict review] ${count} unreviewed heal${count === 1 ? '' : 's'} (maxUnreviewedHeals=${limit}).`;
    const lines = [header, `  Approved heals file: ${options.approvedHealsPath}`];
    if (exceeded) {
      lines.push('  Unreviewed heals:');
      for (const heal of unreviewed) {
        lines.push(
          `    - ${normalizeTestFile(heal.testFile)} > ${heal.testName}: "${heal.originalSelector}" -> "${heal.healedSelector}"`
        );
      }
      lines.push(
        `  Review the suggested page-object patches in ${reportHint}, update the page objects, ` +
          'and approve accepted heals with "npx self-healing-approve".'
      );
    }
    message = lines.join('\n');
  }

  return {
    enabled: true,
    maxUnreviewedHeals: limit,
    approvedHealsPath: options.approvedHealsPath,
    unreviewed,
    count,
    exceeded,
    fileError: error,
    message,
  };
}
