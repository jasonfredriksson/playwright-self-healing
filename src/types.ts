/**
 * Shared type definitions for the self-healing framework.
 */

import type { Frame, Locator, Page } from '@playwright/test';

/** Root that can create Playwright locators (page, frame, or parent locator). */
export type LocatorScope = Page | Frame | Locator;

/** Factory that builds a Playwright locator from a page or frame. */
export type LocatorFactory = (scope: LocatorScope) => Locator;

/** Captured snapshot of an element's state when the test last passed. */
export interface ElementSnapshot {
  id?: number;
  /** Unique key: testFile + testName + original selector. */
  snapshotKey: string;
  /** The test file path this snapshot belongs to. */
  testFile: string;
  /** The test name/title this snapshot belongs to. */
  testName: string;
  /** The original Playwright selector used in the test code. */
  originalSelector: string;
  /** HTML tag name of the element (e.g. 'button', 'input'). */
  tagName: string;
  /** Visible text content of the element. */
  textContent: string;
  /** JSON-serialized map of the element's attributes. */
  attributes: string;
  /** JSON-serialized DOM context (parent chain, siblings). */
  domContext: string;
  /** Bounding box as JSON: { x, y, width, height, viewportWidth?, viewportHeight? }. */
  boundingBox: string | null;
  /** ARIA role if present. */
  ariaRole: string | null;
  /** ARIA label if present. */
  ariaLabel: string | null;
  /** Timestamp of when this snapshot was taken. */
  capturedAt: string;
  /** The selector that was actually used (may differ from original after healing). */
  resolvedSelector: string;
}

/** Snapshot with JSON fields parsed once for scoring. */
export interface ParsedSnapshot {
  snapshot: ElementSnapshot;
  attributes: Record<string, string>;
  domContext: DOMContext;
  boundingBox: BoundingBox | null;
}

/** A candidate element found on the current page during healing. */
export interface CandidateElement {
  /** A temporary selector that can locate this candidate. */
  selector: string;
  tagName: string;
  textContent: string;
  attributes: Record<string, string>;
  domContext: DOMContext;
  boundingBox: BoundingBox | null;
  ariaRole: string | null;
  ariaLabel: string | null;
}

/** Bounding box of an element on the page. */
export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Viewport width at capture time. */
  viewportWidth?: number;
  /** Viewport height at capture time. */
  viewportHeight?: number;
}

/** Structural context of an element in the DOM tree. */
export interface DOMContext {
  /** Chain of parent tag names from element up to body. */
  parentChain: ParentInfo[];
  /** Tag names and text of preceding siblings. */
  previousSiblings: SiblingInfo[];
  /** Tag names and text of following siblings. */
  nextSiblings: SiblingInfo[];
  /** The element's index among its parent's children. */
  childIndex: number;
  /** Total number of siblings at the same level. */
  siblingCount: number;
}

export interface ParentInfo {
  tagName: string;
  id: string | null;
  classes: string[];
}

export interface SiblingInfo {
  tagName: string;
  textContent: string;
  id: string | null;
}

/** Result of a healing attempt. */
export interface HealingResult {
  /** Whether a replacement locator was applied (including review-tier heals). */
  healed: boolean;
  /** The new selector found by the healing engine (if healed). */
  newSelector: string | null;
  /** Confidence score of the healing (0-1). */
  confidence: number;
  /** Whether this heal needs human review (confidence between floor and threshold). */
  needsReview: boolean;
  /** Human-readable explanation of what changed and why this candidate was chosen. */
  explanation: string;
  /** The original selector that failed. */
  originalSelector: string;
  /** The candidate element details (if healed). */
  candidate: CandidateElement | null;
  /** Breakdown of similarity scores by category. */
  scoreBreakdown: ScoreBreakdown | null;
  /** Timestamp of the healing event. */
  timestamp: string;
  /** Test context. */
  testFile: string;
  testName: string;
}

/** Detailed breakdown of how the confidence score was calculated. */
export interface ScoreBreakdown {
  textContent: number;
  tagName: number;
  attributes: number;
  structure: number;
  visualPosition: number;
  ariaRole: number;
  weighted: number;
}

/** Healing event for reporting. */
export interface HealingEvent {
  testFile: string;
  testName: string;
  originalSelector: string;
  healedSelector: string | null;
  confidence: number;
  needsReview: boolean;
  healed: boolean;
  explanation: string;
  scoreBreakdown: ScoreBreakdown | null;
  timestamp: string;
}
