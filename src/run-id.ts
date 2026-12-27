/**
 * Shared test-run identifier so parallel workers can enforce maxHealsPerRun.
 */

import * as fs from 'fs';
import * as path from 'path';

export function getRunId(dbPath: string): string {
  if (process.env.PSH_RUN_ID) {
    return process.env.PSH_RUN_ID;
  }

  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const runFile = path.join(dir, 'run-id');
  try {
    return fs.readFileSync(runFile, 'utf8').trim();
  } catch {
    const runId = `${Date.now()}-${process.pid}`;
    try {
      fs.writeFileSync(runFile, runId, { flag: 'wx' });
      return runId;
    } catch {
      try {
        return fs.readFileSync(runFile, 'utf8').trim();
      } catch {
        return runId;
      }
    }
  }
}

export function writeRunId(dbPath: string, runId: string = `${Date.now()}-${process.pid}`): string {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(path.join(dir, 'run-id'), runId);
  process.env.PSH_RUN_ID = runId;
  return runId;
}
