import { describe, expect, it } from 'vitest';
import {
  buildLabelSelector,
  buildPlaceholderSelector,
  buildRoleSelector,
  buildTextSelector,
} from '../../src/selector-utils';
import { HealablePage } from '../../src/healable-page';
import { createConfig } from '../../src/config';
import { HealingEngine } from '../../src/healing-engine';
import { SnapshotStore } from '../../src/snapshot-store';
import { tempDbPath } from '../helpers';
import * as fs from 'fs';
import * as path from 'path';

describe('selector builders', () => {
  it('preserves RegExp name sources and flags for getByRole', () => {
    expect(buildRoleSelector('button', { name: /sign in/i })).toBe(
      'role=button[name=/sign in/i]'
    );
    expect(buildRoleSelector('button', { name: 'Sign in' })).toBe(
      'role=button[name="Sign in"]'
    );
    expect(buildRoleSelector('button', { name: 'Sign in', exact: true })).toBe(
      'role=button[name="Sign in"s]'
    );
  });

  it('preserves RegExp values for text, label, and placeholder helpers', () => {
    expect(buildTextSelector(/welcome/i)).toBe('text=/welcome/i');
    expect(buildLabelSelector(/email/i)).toBe('label=/email/i');
    expect(buildPlaceholderSelector(/search/i)).toBe('[placeholder=/search/i]');
  });
});

describe('HealablePage shorthand selectors', () => {
  it('stores a case-insensitive RegExp role name on the locator', () => {
    const dbPath = tempDbPath();
    const config = createConfig({ dbPath });
    const store = new SnapshotStore(dbPath);
    const engine = new HealingEngine(config, store);
    const healable = new HealablePage({} as any, engine, config, 'file', 'test');

    expect(healable.getByRole('button', { name: /sign in/i }).getOriginalSelector()).toBe(
      'role=button[name=/sign in/i]'
    );

    store.close();
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  });
});
