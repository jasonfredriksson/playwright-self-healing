/**
 * Shared test-run identifier so parallel workers can enforce maxHealsPerRun.
 *
 * A run is owned by the Playwright main process (`process.pid` in the reporter,
 * `process.ppid` in workers). A leftover run-id from a previous invocation is
 * treated as stale so heal counts cannot accumulate across runs.
 */

import * as fs from 'fs';
import * as path from 'path';

interface RunRecord {
  id: string;
  owner: string;
}

export function getRunId(dbPath: string): string {
  if (process.env.PSH_RUN_ID) {
    return process.env.PSH_RUN_ID;
  }

  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const runFile = runFilePath(dbPath);
  const owner = currentOwner();
  const existing = readRunRecord(runFile);
  if (existing && existing.owner === owner) {
    return existing.id;
  }

  const record: RunRecord = {
    id: `${Date.now()}-${process.pid}`,
    owner,
  };

  try {
    fs.writeFileSync(runFile, JSON.stringify(record), { flag: 'wx' });
    return record.id;
  } catch {
    const raced = readRunRecord(runFile);
    if (raced && raced.owner === owner) {
      return raced.id;
    }
    fs.writeFileSync(runFile, JSON.stringify(record));
    return record.id;
  }
}

export function writeRunId(dbPath: string, runId: string = `${Date.now()}-${process.pid}`): string {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const record: RunRecord = { id: runId, owner: String(process.pid) };
  fs.writeFileSync(runFilePath(dbPath), JSON.stringify(record));
  process.env.PSH_RUN_ID = runId;
  return runId;
}

export function resetRunId(dbPath: string): string {
  delete process.env.PSH_RUN_ID;
  const runId = `${Date.now()}-${process.pid}`;
  return writeRunId(dbPath, runId);
}

function runFilePath(dbPath: string): string {
  return path.join(path.dirname(dbPath), 'run-id');
}

function currentOwner(): string {
  if (process.env.TEST_WORKER_INDEX !== undefined) {
    return String(process.ppid || process.pid);
  }
  return String(process.pid);
}

function readRunRecord(runFile: string): RunRecord | null {
  try {
    const raw = fs.readFileSync(runFile, 'utf8').trim();
    if (!raw) return null;
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw) as RunRecord;
      if (parsed?.id && parsed?.owner) return parsed;
    }
    // Older plain-text run ids are treated as stale so counts cannot leak.
    return null;
  } catch {
    return null;
  }
}
