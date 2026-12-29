/**
 * Configuration for the self-healing framework.
 *
 * Controls confidence thresholds, healing limits, feature flags,
 * and storage paths. All values can be overridden at runtime.
 */

export type StorageBackend = 'auto' | 'sqlite' | 'json';

export interface HealingConfig {
  /** Minimum confidence score (0-1) to auto-heal a locator. Below this, the heal is flagged for review. */
  confidenceThreshold: number;

  /** Maximum number of locators that can be healed in a single test. Exceeding this fails the test. */
  maxHealsPerTest: number;

  /** Maximum number of heals across an entire test run before the suite is halted. */
  maxHealsPerRun: number;

  /** Enable or disable healing globally. When false, tests fail normally on locator errors. */
  enabled: boolean;

  /** Path to the SQLite database file for snapshot storage. */
  dbPath: string;

  /**
   * @deprecated Screenshots are not captured. The option is accepted so existing
   * configs keep working, but it has no effect.
   */
  captureScreenshots: boolean;

  /** Whether to log detailed healing events to the console during runs. */
  verbose: boolean;

  /** Number of sibling/parent levels to capture in DOM context snapshots. */
  domContextDepth: number;

  /**
   * Weights for the similarity scoring algorithm.
   * Each weight should be between 0 and 1. They are normalized internally.
   */
  similarityWeights: SimilarityWeights;

  /**
   * When a heal's confidence is below the threshold but above this floor,
   * it is flagged as "needs review" rather than outright rejected.
   */
  reviewFloorThreshold: number;

  /** Categories of selectors that should NEVER be healed (e.g. assertion-related). */
  noHealPatterns: string[];

  /**
   * Maximum time (ms) to wait for a locator before giving up.
   * Action methods may override this with their own `timeout` option.
   */
  timeout: number;

  /**
   * Fast initial lookup (ms) before considering a locator missing.
   */
  probeTimeout: number;

  /**
   * Extra wait (ms) after `probeTimeout` for a slow-loading original locator
   * before healing starts. Ignored when `fastHeal` is true.
   */
  healGraceTimeout: number;

  /**
   * When true, review-tier heals are recorded and the test fails *before*
   * the action runs, so CI can require a human to confirm the replacement.
   */
  failOnReview: boolean;

  /**
   * When true, healing may start immediately after `probeTimeout`.
   * Default false: wait `healGraceTimeout` as well so slow-loading elements
   * still have a chance to appear.
   */
  fastHeal: boolean;

  /**
   * When true, `count()`, `isVisible()`, and `isHidden()` may heal a missing
   * locator. Default false so absence checks cannot mask a deleted element.
   */
  healAbsenceQueries: boolean;

  /**
   * If the top two candidates are closer than this margin, the heal is
   * rejected as ambiguous instead of picking the first match in DOM order.
   */
  minAmbiguityMargin: number;

  /** Maximum number of candidates scored after visibility and relevance prefiltering. */
  maxCandidates: number;

  /**
   * Storage backend. `auto` prefers SQLite (`better-sqlite3`, then `node:sqlite`)
   * and falls back to a JSON file store when native SQLite cannot be loaded.
   */
  storage: StorageBackend;

  /** Redact sensitive attribute values before snapshots are persisted. */
  redactSensitiveData: boolean;

  /** Maximum healing_log rows to retain. Older rows are pruned automatically. */
  healingLogLimit: number;

  /**
   * Strict CI: maximum number of applied heals, including auto-heals above
   * `confidenceThreshold`, that are not listed in the approved-heals file.
   * When the PSH reporter counts more unreviewed heals than this at the end of
   * the run, it fails the run. `0` fails on any unreviewed heal.
   * Default `undefined`: the check is off and existing behaviour is unchanged.
   * Requires the `playwright-self-healing/reporter` reporter.
   */
  maxUnreviewedHeals?: number;

  /**
   * Path to the approved-heals file used by `maxUnreviewedHeals`, relative to
   * the working directory. Default `.healing-data/approved-heals.json`.
   */
  approvedHealsPath: string;
}

export interface SimilarityWeights {
  /** Weight for exact/partial text content match. */
  textContent: number;
  /** Weight for matching HTML tag name. */
  tagName: number;
  /** Weight for matching element attributes (id, class, data-*, etc.). */
  attributes: number;
  /** Weight for structural position in the DOM tree. */
  structure: number;
  /** Weight for visual proximity (bounding box comparison). */
  visualPosition: number;
  /** Weight for matching ARIA roles and accessibility attributes. */
  ariaRole: number;
}

export const DEFAULT_CONFIG: HealingConfig = {
  confidenceThreshold: 0.75,
  maxHealsPerTest: 3,
  maxHealsPerRun: 15,
  enabled: true,
  dbPath: '.healing-data/snapshots.db',
  captureScreenshots: false,
  verbose: false,
  domContextDepth: 3,
  similarityWeights: {
    textContent: 0.30,
    tagName: 0.10,
    attributes: 0.25,
    structure: 0.15,
    visualPosition: 0.10,
    ariaRole: 0.10,
  },
  reviewFloorThreshold: 0.50,
  noHealPatterns: [
    'assert',
    'expect',
    'verify',
    'check',
    'validate',
  ],
  timeout: 30000,
  probeTimeout: 1000,
  healGraceTimeout: 2000,
  failOnReview: false,
  fastHeal: false,
  healAbsenceQueries: false,
  minAmbiguityMargin: 0.05,
  maxCandidates: 200,
  storage: 'auto',
  redactSensitiveData: true,
  healingLogLimit: 5000,
  approvedHealsPath: '.healing-data/approved-heals.json',
};

let warnedCaptureScreenshots = false;

/**
 * Merges a partial config with the defaults.
 */
export function createConfig(overrides: Partial<HealingConfig> = {}): HealingConfig {
  if (overrides.captureScreenshots && !warnedCaptureScreenshots) {
    warnedCaptureScreenshots = true;
    console.warn(
      '[playwright-self-healing] captureScreenshots is deprecated and ignored. Screenshots are not stored in snapshots.'
    );
  }

  const merged: HealingConfig = {
    ...DEFAULT_CONFIG,
    ...overrides,
    captureScreenshots: false,
    similarityWeights: {
      ...DEFAULT_CONFIG.similarityWeights,
      ...(overrides.similarityWeights || {}),
    },
  };

  const limit = merged.maxUnreviewedHeals;
  if (limit !== undefined && limit !== null) {
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 0) {
      throw new Error(
        `[playwright-self-healing] maxUnreviewedHeals must be a non-negative integer, received ${String(limit)}.`
      );
    }
  }
  if (typeof merged.approvedHealsPath !== 'string' || merged.approvedHealsPath.trim() === '') {
    throw new Error('[playwright-self-healing] approvedHealsPath must be a non-empty string.');
  }

  return merged;
}

/**
 * Identity helper that types a healing config object for playwright.config.ts.
 */
export function defineHealingConfig(config: Partial<HealingConfig>): Partial<HealingConfig> {
  return config;
}
