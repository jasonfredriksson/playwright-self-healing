import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { SnapshotStore } from '../../src/snapshot-store';
import { HealingEngine } from '../../src/healing-engine';
import { createConfig } from '../../src/config';
import { getRunId, writeRunId } from '../../src/run-id';
import { snapshotLookupFiles } from '../../src/paths';
import { tempDbPath } from '../helpers';
import {
  closeHarness,
  createHarness,
  HealingHarness,
  setHtml,
} from '../helpers';

describe('upgrade compatibility', () => {
  let harness: HealingHarness | undefined;
  const dirs: string[] = [];

  afterEach(async () => {
    if (harness) {
      await closeHarness(harness);
      harness = undefined;
    }
    for (const dir of dirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    dirs.length = 0;
  });

  it('finds snapshots stored with absolute 1.1.0 test file paths', () => {
    const absolute = path.resolve('tests/login.spec.ts');
    expect(snapshotLookupFiles('tests/login.spec.ts')).toContain(absolute);
  });

  it('heals a getByRole locator using a 1.1.0 snapshot key', async () => {
    harness = await createHarness({ timeout: 1500 }, 'legacy role');
    await setHtml(
      harness.page,
      '<button id="signin" type="button" aria-label="Sign in">Continue</button>'
    );
    harness.store.upsertSnapshot({
      snapshotKey: SnapshotStore.makeKey(
        'tests/integration.test.ts',
        'legacy role',
        'role=button[name="Sign in"s]'
      ),
      testFile: 'tests/integration.test.ts',
      testName: 'legacy role',
      originalSelector: 'role=button[name="Sign in"s]',
      tagName: 'button',
      textContent: 'Continue',
      attributes: JSON.stringify({ id: 'signin', type: 'button' }),
      domContext: JSON.stringify({
        parentChain: [],
        previousSiblings: [],
        nextSiblings: [],
        childIndex: 0,
        siblingCount: 1,
      }),
      boundingBox: JSON.stringify({ x: 0, y: 0, width: 80, height: 24 }),
      ariaRole: null,
      ariaLabel: null,
      capturedAt: new Date().toISOString(),
      resolvedSelector: 'role=button[name="Sign in"s]',
    });

    await setHtml(harness.page, '<button id="login-submit" type="button">Continue</button>');
    await harness.healable.getByRole('button', { name: 'Sign in', exact: true }).click();
    expect(harness.healable.getEvents()[0]?.healed).toBe(true);
  });

  it('starts a new run id when a leftover run file belongs to another process', () => {
    const dbPath = tempDbPath();
    dirs.push(path.dirname(dbPath));
    writeRunId(dbPath, 'old-run');
    delete process.env.PSH_RUN_ID;
    const runFile = path.join(path.dirname(dbPath), 'run-id');
    fs.writeFileSync(runFile, JSON.stringify({ id: 'old-run', owner: '1' }));

    const next = getRunId(dbPath);
    expect(next).not.toBe('old-run');
  });

  it('lets HealingEngine.resetRunCounter clear the current run count', () => {
    const dbPath = tempDbPath();
    dirs.push(path.dirname(dbPath));
    const store = new SnapshotStore(dbPath);
    const engine = new HealingEngine(createConfig({ dbPath, maxHealsPerRun: 1 }), store);
    const runId = getRunId(dbPath);
    store.incrementRunHeals(runId);
    expect(engine.getHealCounts().run).toBe(1);
    engine.resetRunCounter();
    expect(engine.getHealCounts().run).toBe(0);
    store.close();
  });
});
