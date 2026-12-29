#!/usr/bin/env node

/**
 * Approve heals from the last PSH healing report.
 *
 * Strict CI (`maxUnreviewedHeals`) counts every applied heal that is not
 * listed in the approved-heals file. After reviewing the suggested
 * page-object patches in the report, run this command to record the heals
 * from the last report as approved.
 *
 * Usage:
 *   npx self-healing-approve [options]
 *
 * Options:
 *   --report <path>    Healing report to read (default .healing-data/reports/healing-report.json)
 *   --approved <path>  Approved-heals file to update (default .healing-data/approved-heals.json)
 *   --dry-run          Show what would be approved without writing the file
 *   --list             Print the currently approved heals and exit
 *   -h, --help         Show this help
 */

'use strict';

const fs = require('fs');
const path = require('path');

function loadApi() {
  try {
    return require('../dist/index.js');
  } catch (error) {
    console.error('Could not load playwright-self-healing from ../dist. Build the package first (npm run build).');
    console.error(error && error.message ? error.message : error);
    process.exit(1);
  }
}

function parseArgs(argv) {
  const options = { dryRun: false, list: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--list') options.list = true;
    else if (arg === '-h' || arg === '--help') options.help = true;
    else if (arg === '--report' || arg === '--approved') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) {
        throw new Error(`${arg} needs a path.`);
      }
      options[arg === '--report' ? 'report' : 'approved'] = value;
    } else if (arg.startsWith('--report=')) options.report = arg.slice('--report='.length);
    else if (arg.startsWith('--approved=')) options.approved = arg.slice('--approved='.length);
    else throw new Error(`Unknown option: ${arg}`);
  }
  return options;
}

function help() {
  console.log(`
Usage: npx self-healing-approve [options]

Approves every applied heal in the last PSH healing report by adding it to the
approved-heals file used by maxUnreviewedHeals.

Options:
  --report <path>    Healing report to read (default .healing-data/reports/healing-report.json)
  --approved <path>  Approved-heals file to update (default .healing-data/approved-heals.json)
  --dry-run          Show what would be approved without writing the file
  --list             Print the currently approved heals and exit
  -h, --help         Show this help
`);
}

function describe(entry) {
  return `  - ${entry.testFile} > ${entry.testName}: "${entry.originalSelector}" -> "${entry.healedSelector}"`;
}

/**
 * The reporter writes reports under the Playwright root directory, which is
 * the test directory when the config sets testDir (for example
 * tests/.healing-data/reports/). Look in the default location first, then in
 * immediate subdirectories, and use the most recently written report.
 */
function findDefaultReport(defaultRelativePath) {
  const cwd = process.cwd();
  const primary = path.resolve(cwd, defaultRelativePath);
  if (fs.existsSync(primary)) return primary;

  const candidates = [];
  let entries = [];
  try {
    entries = fs.readdirSync(cwd, { withFileTypes: true });
  } catch {
    return primary;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const candidate = path.join(cwd, entry.name, defaultRelativePath);
    if (fs.existsSync(candidate)) {
      candidates.push({ candidate, mtime: fs.statSync(candidate).mtimeMs });
    }
  }
  if (candidates.length === 0) return primary;
  candidates.sort((a, b) => b.mtime - a.mtime);
  return candidates[0].candidate;
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    help();
    process.exit(1);
  }

  if (options.help) {
    help();
    return;
  }

  const api = loadApi();
  const reportPath = options.report
    ? path.resolve(process.cwd(), options.report)
    : findDefaultReport(api.DEFAULT_REPORT_PATH);
  const approvedPath = path.resolve(process.cwd(), options.approved || api.DEFAULT_APPROVED_HEALS_PATH);

  if (options.list) {
    const { entries, error } = api.readApprovedHeals(approvedPath);
    if (error) {
      console.error(error);
      process.exit(1);
    }
    console.log(`Approved heals file: ${approvedPath}`);
    console.log(`${entries.length} approved heal(s)`);
    entries.forEach((entry) => console.log(describe(entry)));
    return;
  }

  let result;
  try {
    result = api.approveHealsFromReport({ reportPath, approvedPath, dryRun: options.dryRun });
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }

  console.log(`Report: ${reportPath}`);
  console.log(`Approved heals file: ${approvedPath}`);
  console.log(`Applied heals in report: ${result.reportHeals}`);
  if (result.added.length === 0) {
    console.log('No new heals to approve.');
  } else {
    console.log(`${options.dryRun ? 'Would approve' : 'Approved'} ${result.added.length} heal(s):`);
    result.added.forEach((entry) => console.log(describe(entry)));
  }
  console.log(`Total approved: ${result.total}${options.dryRun ? ' (dry run, nothing written)' : ''}`);
}

main();
