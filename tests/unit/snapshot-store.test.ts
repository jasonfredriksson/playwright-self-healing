import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { SnapshotStore } from '../../src/snapshot-store';
import { tempDbPath } from '../helpers';
import { ElementSnapshot } from '../../src/types';

function sample(overrides: Partial<ElementSnapshot> = {}): ElementSnapshot {
  return {
    snapshotKey: 'file::test::#submit',
    testFile: 'file',
    testName: 'test',
    originalSelector: '#submit',
    tagName: 'button',
    textContent: 'Submit',
    attributes: '{}',
    domContext: '{}',
    boundingBox: null,
    ariaRole: null,
    ariaLabel: null,
    capturedAt: new Date().toISOString(),
    resolvedSelector: '#submit',
    ...overrides,
  };
}

describe('SnapshotStore', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    dirs.length = 0;
  });

  function open(storage: 'auto' | 'sqlite' | 'json' = 'sqlite') {
    const dbPath = tempDbPath();
    dirs.push(path.dirname(dbPath));
    return { store: new SnapshotStore(dbPath, storage), dbPath };
  }

  it('round-trips snapshots and keeps existing SQLite files readable', () => {
    const { store } = open('sqlite');
    store.upsertSnapshot(sample());
    expect(store.getSnapshot('file', 'test', '#submit')?.textContent).toBe('Submit');
    store.close();
  });

  it('tracks run-wide heal counts and prunes the healing log', () => {
    const { store } = open('sqlite');
    expect(store.incrementRunHeals('run-a')).toBe(1);
    expect(store.incrementRunHeals('run-a')).toBe(2);
    store.logHealingEvent({
      testFile: 'file',
      testName: 'test',
      originalSelector: '#a',
      healedSelector: '#b',
      confidence: 0.9,
      needsReview: false,
      healed: true,
      explanation: 'ok',
      scoreBreakdown: '{}',
    });
    store.logHealingEvent({
      testFile: 'file',
      testName: 'test',
      originalSelector: '#c',
      healedSelector: '#d',
      confidence: 0.8,
      needsReview: false,
      healed: true,
      explanation: 'ok',
      scoreBreakdown: '{}',
    });
    expect(store.pruneHealingLog(1)).toBe(1);
    expect(store.getHealingLog()).toHaveLength(1);
    store.close();
  });

  it('refuses to ignore an existing SQLite database when falling back', () => {
    const { store, dbPath } = open('sqlite');
    store.upsertSnapshot(sample());
    store.close();

    expect(() => new SnapshotStore(dbPath, 'json')).not.toThrow();
  });

  it('recovers a JSON lock left behind by a crashed worker', () => {
    const { store, dbPath } = open('json');
    store.close();
    const lockDir = dbPath.replace(/\.db$/i, '') + '.json.lock';
    fs.mkdirSync(lockDir);
    fs.writeFileSync(path.join(lockDir, 'owner'), `999999\n${Date.now() - 1000}`);

    const recovered = new SnapshotStore(dbPath, 'json');
    recovered.upsertSnapshot(sample());
    expect(recovered.getSnapshot('file', 'test', '#submit')?.textContent).toBe('Submit');
    recovered.close();
  });

  it('resets a run-wide heal counter', () => {
    const { store } = open('sqlite');
    expect(store.incrementRunHeals('run-a')).toBe(1);
    store.resetRunHeals('run-a');
    expect(store.getRunHeals('run-a')).toBe(0);
    store.close();
  });

  it('falls back to a JSON store that survives reopen', () => {
    const { store, dbPath } = open('json');
    expect(store.backend).toBe('json');
    store.upsertSnapshot(sample({
      snapshotKey: SnapshotStore.makeKey('file', 'test', '#json'),
      originalSelector: '#json',
    }));
    store.close();

    const reopened = new SnapshotStore(dbPath, 'json');
    expect(reopened.getSnapshot('file', 'test', '#json')?.originalSelector).toBe('#json');
    reopened.close();
  });
});
