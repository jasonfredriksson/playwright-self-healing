import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Browser, Page, chromium } from '@playwright/test';
import { createConfig, HealingConfig } from '../src/config';
import { HealablePage } from '../src/healable-page';
import { HealingEngine } from '../src/healing-engine';
import { SnapshotStore } from '../src/snapshot-store';

export interface HealingHarness {
  browser: Browser;
  page: Page;
  store: SnapshotStore;
  engine: HealingEngine;
  healable: HealablePage;
  dbPath: string;
  config: HealingConfig;
}

export function tempDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psh-'));
  return path.join(dir, 'snapshots.db');
}

export async function createHarness(
  overrides: Partial<HealingConfig> = {},
  testName = 'harness test'
): Promise<HealingHarness> {
  const dbPath = overrides.dbPath ?? tempDbPath();
  const config = createConfig({
    dbPath,
    probeTimeout: 250,
    healGraceTimeout: 200,
    timeout: 1500,
    verbose: false,
    ...overrides,
  });
  const store = new SnapshotStore(config.dbPath, config.storage);
  const engine = new HealingEngine(config, store);
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const healable = new HealablePage(page, engine, config, 'tests/integration.test.ts', testName);

  return { browser, page, store, engine, healable, dbPath, config };
}

export async function closeHarness(harness: HealingHarness): Promise<void> {
  harness.store.close();
  await harness.browser.close();
  fs.rmSync(path.dirname(harness.dbPath), { recursive: true, force: true });
}

export async function setHtml(page: Page, body: string): Promise<void> {
  await page.setContent(`<!DOCTYPE html><html><body>${body}</body></html>`);
}
