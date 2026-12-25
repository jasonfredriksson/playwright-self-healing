import { describe, expect, it } from 'vitest';
import { createConfig } from '../../src/config';
import { HealingEngine } from '../../src/healing-engine';
import {
  selectorMatchesAnyNoHealPattern,
  selectorMatchesNoHealPattern,
} from '../../src/no-heal';
import { SnapshotStore } from '../../src/snapshot-store';
import { tempDbPath } from '../helpers';
import * as fs from 'fs';
import * as path from 'path';

const defaults = createConfig().noHealPatterns;

describe('noHealPatterns', () => {
  it('matches assertion tokens without treating substrings as hits', () => {
    expect(selectorMatchesNoHealPattern('#check-btn', 'check')).toBe(true);
    expect(selectorMatchesNoHealPattern('.form-check', 'check')).toBe(true);
    expect(selectorMatchesNoHealPattern('[data-testid="assert-ok"]', 'assert')).toBe(true);
    expect(selectorMatchesNoHealPattern('#verify', 'verify')).toBe(true);

    expect(selectorMatchesNoHealPattern('#checkout-btn', 'check')).toBe(false);
    expect(selectorMatchesNoHealPattern('#checkbox', 'check')).toBe(false);
    expect(selectorMatchesNoHealPattern('#expected-total', 'expect')).toBe(false);
  });

  it('supports explicit regular-expression patterns', () => {
    expect(selectorMatchesNoHealPattern('#total-assert', '/assert$/')).toBe(true);
    expect(selectorMatchesNoHealPattern('#assert-total', '/assert$/')).toBe(false);
  });

  it('does not refuse healing for #checkout-btn under default patterns', () => {
    expect(selectorMatchesAnyNoHealPattern('#checkout-btn', defaults)).toBe(false);
    expect(selectorMatchesAnyNoHealPattern('#check-status', defaults)).toBe(true);
  });

  it('lets HealingEngine attempt #checkout-btn while blocking assertion selectors', async () => {
    const dbPath = tempDbPath();
    const store = new SnapshotStore(dbPath);
    const engine = new HealingEngine(createConfig({ dbPath }), store);

    const checkout = await engine.attemptHeal({} as any, '#checkout-btn', 'file', 'test');
    expect(checkout.explanation).not.toMatch(/no-heal pattern/i);
    expect(checkout.explanation).toMatch(/No snapshot found/);

    const assertion = await engine.attemptHeal({} as any, '#assert-banner', 'file', 'test');
    expect(assertion.healed).toBe(false);
    expect(assertion.explanation).toMatch(/no-heal pattern/i);

    store.close();
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  });
});
