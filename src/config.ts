/**
 * Configuration for the self-healing framework.
 *
 * Controls confidence thresholds, healing limits, feature flags,
 * and storage paths. All values can be overridden at runtime.
 */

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

  /** Whether to capture screenshots as part of element snapshots. */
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
   * Fast initial lookup (ms) before attempting to heal a missing locator.
   * Keeps broken selectors from waiting the full action timeout.
   */
  probeTimeout: number;

  /**
   * When true, review-tier heals are applied and recorded, then the test fails
   * so CI can require a human to confirm the replacement.
   */
  failOnReview: boolean;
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
  failOnReview: false,
};

/**
 * Merges a partial config with the defaults.
 */
export function createConfig(overrides: Partial<HealingConfig> = {}): HealingConfig {
  return {
    ...DEFAULT_CONFIG,
    ...overrides,
    similarityWeights: {
      ...DEFAULT_CONFIG.similarityWeights,
      ...(overrides.similarityWeights || {}),
    },
  };
}
