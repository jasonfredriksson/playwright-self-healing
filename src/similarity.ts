/**
 * Similarity scoring engine.
 *
 * Compares a candidate element from the current page against a
 * stored snapshot from the last passing run. Produces a confidence
 * score (0–1) and a detailed breakdown by category.
 */

import { SimilarityWeights } from './config';
import { compareTagNames } from './tag-groups';
import {
  ElementSnapshot,
  CandidateElement,
  ScoreBreakdown,
  DOMContext,
  BoundingBox,
  ParsedSnapshot,
} from './types';

const DEFAULT_VIEWPORT = { width: 1280, height: 720 };

/**
 * Parse snapshot JSON once so candidate scoring does not repeat the work.
 */
export function parseSnapshot(snapshot: ElementSnapshot): ParsedSnapshot {
  return {
    snapshot,
    attributes: safeParse(snapshot.attributes, {}),
    domContext: safeParse(snapshot.domContext, emptyDomContext()),
    boundingBox: snapshot.boundingBox ? safeParse(snapshot.boundingBox, null) : null,
  };
}

/**
 * Compute overall similarity between a stored snapshot and a candidate element.
 */
export function computeSimilarity(
  snapshot: ElementSnapshot,
  candidate: CandidateElement,
  weights: SimilarityWeights
): { score: number; breakdown: ScoreBreakdown } {
  return computeParsedSimilarity(parseSnapshot(snapshot), candidate, weights);
}

export function computeParsedSimilarity(
  parsed: ParsedSnapshot,
  candidate: CandidateElement,
  weights: SimilarityWeights
): { score: number; breakdown: ScoreBreakdown } {
  const snapshot = parsed.snapshot;
  const textScore = compareTextContent(snapshot.textContent, candidate.textContent);
  const tagScore = compareTagNames(snapshot.tagName, candidate.tagName);
  const attrScore = compareAttributes(parsed.attributes, candidate.attributes);
  const structScore = compareStructure(parsed.domContext, candidate.domContext);
  const visualScore = compareVisualPosition(parsed.boundingBox, candidate.boundingBox);
  const ariaScore = compareAria(
    snapshot.ariaRole,
    snapshot.ariaLabel,
    candidate.ariaRole,
    candidate.ariaLabel
  );

  const totalWeight =
    weights.textContent +
    weights.tagName +
    weights.attributes +
    weights.structure +
    weights.visualPosition +
    weights.ariaRole;

  const weighted =
    totalWeight > 0
      ? (textScore * weights.textContent +
          tagScore * weights.tagName +
          attrScore * weights.attributes +
          structScore * weights.structure +
          visualScore * weights.visualPosition +
          ariaScore * weights.ariaRole) /
        totalWeight
      : 0;

  const breakdown: ScoreBreakdown = {
    textContent: round(textScore),
    tagName: round(tagScore),
    attributes: round(attrScore),
    structure: round(structScore),
    visualPosition: round(visualScore),
    ariaRole: round(ariaScore),
    weighted: round(weighted),
  };

  return { score: round(weighted), breakdown };
}

// ─── Individual Comparators ──────────────────────────────────────────

/**
 * Compare text content using normalized Levenshtein distance.
 * Both-empty text is neutral: it is common for inputs and icon buttons
 * and should not award a free perfect match.
 */
export function compareTextContent(stored: string, candidate: string): number {
  const a = normalize(stored);
  const b = normalize(candidate);

  if (a.length === 0 && b.length === 0) return 0.5;
  if (a === b) return 1.0;
  if (a.length === 0 || b.length === 0) return 0.0;

  const maxLen = Math.max(a.length, b.length);
  const distance = levenshtein(a, b);
  return Math.max(0, 1 - distance / maxLen);
}

function compareTagName(stored: string, candidate: string): number {
  return compareTagNames(stored, candidate);
}

/**
 * Compare element attributes using Jaccard similarity on key-value pairs.
 * Gives extra weight to important attributes like id, data-testid, name, type.
 * Class lists are compared as tokens after dropping obvious hash classes.
 */
function compareAttributes(
  stored: Record<string, string>,
  candidate: Record<string, string>
): number {
  const highPriorityKeys = ['id', 'data-testid', 'data-test-id', 'name', 'type', 'href', 'src', 'class'];
  const ignoredKeys = ['style'];

  const storedFiltered = filterKeys(stored, ignoredKeys);
  const candidateFiltered = filterKeys(candidate, ignoredKeys);

  const allKeys = new Set([
    ...Object.keys(storedFiltered),
    ...Object.keys(candidateFiltered),
  ]);

  if (allKeys.size === 0) return 0.5;

  let matchScore = 0;
  let totalWeight = 0;

  for (const key of allKeys) {
    const weight = highPriorityKeys.includes(key) ? 3.0 : 1.0;
    totalWeight += weight;

    const storedVal = storedFiltered[key];
    const candidateVal = candidateFiltered[key];

    if (storedVal === undefined || candidateVal === undefined) {
      matchScore += 0;
    } else if (key === 'class') {
      matchScore += weight * compareClassLists(storedVal, candidateVal);
    } else if (storedVal === candidateVal) {
      matchScore += weight;
    } else {
      const similarity = compareTextContent(storedVal, candidateVal);
      matchScore += weight * (similarity === 0.5 && !storedVal && !candidateVal ? 0.5 : similarity);
    }
  }

  return totalWeight > 0 ? matchScore / totalWeight : 0;
}

function compareClassLists(stored: string, candidate: string): number {
  const a = normalizeClassTokens(stored);
  const b = normalizeClassTokens(candidate);
  if (a.length === 0 && b.length === 0) return 0.5;
  if (a.length === 0 || b.length === 0) return 0.0;

  const setA = new Set(a);
  const setB = new Set(b);
  let overlap = 0;
  for (const token of setA) {
    if (setB.has(token)) overlap++;
  }
  const union = new Set([...setA, ...setB]).size;
  return union > 0 ? overlap / union : 0.5;
}

function normalizeClassTokens(value: string): string[] {
  return value
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0 && !isHashClass(token));
}

function isHashClass(token: string): boolean {
  return /^(css|sc|jsx|emotion)-[a-z0-9]+$/i.test(token) || /__[a-z0-9]{5,}$/i.test(token);
}

/**
 * Compare DOM structure: parent chain, sibling context, child index.
 */
function compareStructure(stored: DOMContext, candidate: DOMContext): number {
  if (!stored || !candidate) return 0;

  let score = 0;
  let factors = 0;

  if (stored.parentChain && candidate.parentChain) {
    const minLen = Math.min(stored.parentChain.length, candidate.parentChain.length);
    const maxLen = Math.max(stored.parentChain.length, candidate.parentChain.length);
    let parentMatches = 0;

    for (let i = 0; i < minLen; i++) {
      const sp = stored.parentChain[i];
      const cp = candidate.parentChain[i];
      if (sp.tagName === cp.tagName) {
        parentMatches += 0.5;
        if (sp.id && sp.id === cp.id) parentMatches += 0.5;
        else if (arraysOverlap(sp.classes, cp.classes)) parentMatches += 0.3;
      }
    }

    score += maxLen > 0 ? parentMatches / maxLen : 0;
    factors++;
  }

  if (stored.siblingCount > 0 && candidate.siblingCount > 0) {
    const storedPos = stored.childIndex / stored.siblingCount;
    const candidatePos = candidate.childIndex / candidate.siblingCount;
    score += 1 - Math.abs(storedPos - candidatePos);
    factors++;
  }

  const siblingScore = compareSiblings(
    stored.previousSiblings || [],
    stored.nextSiblings || [],
    candidate.previousSiblings || [],
    candidate.nextSiblings || []
  );
  score += siblingScore;
  factors++;

  return factors > 0 ? score / factors : 0;
}

/**
 * Compare visual position using document-relative bounding boxes and
 * the viewport recorded with the snapshot.
 */
function compareVisualPosition(
  stored: BoundingBox | null,
  candidate: BoundingBox | null
): number {
  if (!stored || !candidate) return 0.5;

  const storedCenterX = stored.x + stored.width / 2;
  const storedCenterY = stored.y + stored.height / 2;
  const candidateCenterX = candidate.x + candidate.width / 2;
  const candidateCenterY = candidate.y + candidate.height / 2;

  const distance = Math.sqrt(
    Math.pow(storedCenterX - candidateCenterX, 2) +
    Math.pow(storedCenterY - candidateCenterY, 2)
  );

  const viewportWidth =
    stored.viewportWidth || candidate.viewportWidth || DEFAULT_VIEWPORT.width;
  const viewportHeight =
    stored.viewportHeight || candidate.viewportHeight || DEFAULT_VIEWPORT.height;
  const viewportDiag = Math.sqrt(viewportWidth * viewportWidth + viewportHeight * viewportHeight);
  const positionScore = Math.max(0, 1 - distance / (viewportDiag * 0.3));

  const storedArea = stored.width * stored.height;
  const candidateArea = candidate.width * candidate.height;
  const maxArea = Math.max(storedArea, candidateArea);
  const sizeScore = maxArea > 0 ? Math.min(storedArea, candidateArea) / maxArea : 1;

  return positionScore * 0.7 + sizeScore * 0.3;
}

function compareAria(
  storedRole: string | null,
  storedLabel: string | null,
  candidateRole: string | null,
  candidateLabel: string | null
): number {
  let score = 0;
  let factors = 0;

  if (storedRole || candidateRole) {
    score += storedRole === candidateRole ? 1 : 0;
    factors++;
  }

  if (storedLabel || candidateLabel) {
    if (storedLabel && candidateLabel) {
      score += compareTextContent(storedLabel, candidateLabel);
    } else {
      score += 0;
    }
    factors++;
  }

  if (factors === 0) return 0.5;
  return score / factors;
}

function compareSiblings(
  storedPrev: { tagName: string; textContent: string }[],
  storedNext: { tagName: string; textContent: string }[],
  candidatePrev: { tagName: string; textContent: string }[],
  candidateNext: { tagName: string; textContent: string }[]
): number {
  const prevScore = compareSiblingList(storedPrev, candidatePrev);
  const nextScore = compareSiblingList(storedNext, candidateNext);
  return (prevScore + nextScore) / 2;
}

function compareSiblingList(
  stored: { tagName: string; textContent: string }[],
  candidate: { tagName: string; textContent: string }[]
): number {
  if (stored.length === 0 && candidate.length === 0) return 1.0;
  if (stored.length === 0 || candidate.length === 0) return 0.0;

  const minLen = Math.min(stored.length, candidate.length);
  let matches = 0;

  for (let i = 0; i < minLen; i++) {
    if (stored[i].tagName === candidate[i].tagName) {
      matches += 0.5;
      if (normalize(stored[i].textContent) === normalize(candidate[i].textContent)) {
        matches += 0.5;
      }
    }
  }

  return matches / Math.max(stored.length, candidate.length);
}

function normalize(text: string): string {
  return (text || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function filterKeys(
  obj: Record<string, string>,
  keysToRemove: string[]
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (!keysToRemove.includes(key)) {
      result[key] = value;
    }
  }
  return result;
}

function arraysOverlap(a: string[], b: string[]): boolean {
  const setA = new Set(a);
  return b.some((item) => setA.has(item));
}

function round(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 1000) / 1000;
}

function safeParse<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

function emptyDomContext(): DOMContext {
  return {
    parentChain: [],
    previousSiblings: [],
    nextSiblings: [],
    childIndex: 0,
    siblingCount: 1,
  };
}

function levenshtein(a: string, b: string): number {
  const matrix: number[][] = [];

  for (let i = 0; i <= b.length; i++) {
    matrix[i] = [i];
  }
  for (let j = 0; j <= a.length; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1
        );
      }
    }
  }

  return matrix[b.length][a.length];
}

// Keep the named helper available for older internal imports/tests.
export { compareTagName };
