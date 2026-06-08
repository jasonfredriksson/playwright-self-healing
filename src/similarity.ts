/**
 * Similarity scoring engine.
 *
 * Compares a candidate element from the current page against a
 * stored snapshot from the last passing run. Produces a confidence
 * score (0–1) and a detailed breakdown by category.
 */

import { SimilarityWeights } from './config';
import {
  ElementSnapshot,
  CandidateElement,
  ScoreBreakdown,
  DOMContext,
  BoundingBox,
} from './types';

/**
 * Compute overall similarity between a stored snapshot and a candidate element.
 */
export function computeSimilarity(
  snapshot: ElementSnapshot,
  candidate: CandidateElement,
  weights: SimilarityWeights
): { score: number; breakdown: ScoreBreakdown } {
  const textScore = compareTextContent(snapshot.textContent, candidate.textContent);
  const tagScore = compareTagName(snapshot.tagName, candidate.tagName);
  const attrScore = compareAttributes(
    JSON.parse(snapshot.attributes),
    candidate.attributes
  );
  const structScore = compareStructure(
    JSON.parse(snapshot.domContext),
    candidate.domContext
  );
  const visualScore = compareVisualPosition(
    snapshot.boundingBox ? JSON.parse(snapshot.boundingBox) : null,
    candidate.boundingBox
  );
  const ariaScore = compareAria(
    snapshot.ariaRole,
    snapshot.ariaLabel,
    candidate.ariaRole,
    candidate.ariaLabel
  );

  // Normalize weights so they sum to 1
  const totalWeight =
    weights.textContent +
    weights.tagName +
    weights.attributes +
    weights.structure +
    weights.visualPosition +
    weights.ariaRole;

  const weighted =
    (textScore * weights.textContent +
      tagScore * weights.tagName +
      attrScore * weights.attributes +
      structScore * weights.structure +
      visualScore * weights.visualPosition +
      ariaScore * weights.ariaRole) /
    totalWeight;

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
 * Returns 1.0 for exact match, approaches 0 for completely different strings.
 */
function compareTextContent(stored: string, candidate: string): number {
  const a = normalize(stored);
  const b = normalize(candidate);

  if (a === b) return 1.0;
  if (a.length === 0 && b.length === 0) return 1.0;
  if (a.length === 0 || b.length === 0) return 0.0;

  const maxLen = Math.max(a.length, b.length);
  const distance = levenshtein(a, b);
  return Math.max(0, 1 - distance / maxLen);
}

/**
 * Compare tag names. Exact match = 1.0, mismatch = 0.0.
 * Special case: similar tags (e.g. div/section, a/button) get partial credit.
 */
function compareTagName(stored: string, candidate: string): number {
  const a = stored.toLowerCase();
  const b = candidate.toLowerCase();

  if (a === b) return 1.0;

  // Semantically similar tags get partial credit
  const similarGroups: string[][] = [
    ['div', 'section', 'article', 'main', 'aside'],
    ['a', 'button'],
    ['input', 'textarea'],
    ['ul', 'ol'],
    ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'],
    ['span', 'label', 'p'],
  ];

  for (const group of similarGroups) {
    if (group.includes(a) && group.includes(b)) {
      return 0.5;
    }
  }

  return 0.0;
}

/**
 * Compare element attributes using Jaccard similarity on key-value pairs.
 * Gives extra weight to important attributes like id, data-testid, name, type.
 */
function compareAttributes(
  stored: Record<string, string>,
  candidate: Record<string, string>
): number {
  const highPriorityKeys = ['id', 'data-testid', 'data-test-id', 'name', 'type', 'href', 'src'];
  const ignoredKeys = ['style', 'class']; // class is compared separately via structure

  // Filter out ignored keys
  const storedFiltered = filterKeys(stored, ignoredKeys);
  const candidateFiltered = filterKeys(candidate, ignoredKeys);

  const allKeys = new Set([
    ...Object.keys(storedFiltered),
    ...Object.keys(candidateFiltered),
  ]);

  if (allKeys.size === 0) return 1.0; // Both have no attributes

  let matchScore = 0;
  let totalWeight = 0;

  for (const key of allKeys) {
    const weight = highPriorityKeys.includes(key) ? 3.0 : 1.0;
    totalWeight += weight;

    const storedVal = storedFiltered[key];
    const candidateVal = candidateFiltered[key];

    if (storedVal === undefined || candidateVal === undefined) {
      // Key missing in one — partial penalty
      matchScore += 0;
    } else if (storedVal === candidateVal) {
      matchScore += weight;
    } else {
      // Partial match for similar values
      const similarity = compareTextContent(storedVal, candidateVal);
      matchScore += weight * similarity;
    }
  }

  return totalWeight > 0 ? matchScore / totalWeight : 0;
}

/**
 * Compare DOM structure: parent chain, sibling context, child index.
 */
function compareStructure(stored: DOMContext, candidate: DOMContext): number {
  if (!stored || !candidate) return 0;

  let score = 0;
  let factors = 0;

  // Compare parent chain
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

  // Compare child index position
  if (stored.siblingCount > 0 && candidate.siblingCount > 0) {
    const storedPos = stored.childIndex / stored.siblingCount;
    const candidatePos = candidate.childIndex / candidate.siblingCount;
    score += 1 - Math.abs(storedPos - candidatePos);
    factors++;
  }

  // Compare sibling context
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
 * Compare visual position using bounding box overlap and proximity.
 */
function compareVisualPosition(
  stored: BoundingBox | null,
  candidate: BoundingBox | null
): number {
  if (!stored || !candidate) return 0.5; // Neutral if bounding box unavailable

  // Euclidean distance between centers
  const storedCenterX = stored.x + stored.width / 2;
  const storedCenterY = stored.y + stored.height / 2;
  const candidateCenterX = candidate.x + candidate.width / 2;
  const candidateCenterY = candidate.y + candidate.height / 2;

  const distance = Math.sqrt(
    Math.pow(storedCenterX - candidateCenterX, 2) +
    Math.pow(storedCenterY - candidateCenterY, 2)
  );

  // Normalize by viewport diagonal (assume 1920x1080)
  const viewportDiag = Math.sqrt(1920 * 1920 + 1080 * 1080);
  const positionScore = Math.max(0, 1 - distance / (viewportDiag * 0.3));

  // Size similarity
  const storedArea = stored.width * stored.height;
  const candidateArea = candidate.width * candidate.height;
  const maxArea = Math.max(storedArea, candidateArea);
  const sizeScore = maxArea > 0 ? Math.min(storedArea, candidateArea) / maxArea : 1;

  return positionScore * 0.7 + sizeScore * 0.3;
}

/**
 * Compare ARIA roles and labels.
 */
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

  // If neither has any ARIA info, it's neutral
  if (factors === 0) return 0.5;
  return score / factors;
}

// ─── Helper Functions ──────────────────────────────────────────────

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
  return Math.round(n * 1000) / 1000;
}

/**
 * Simple Levenshtein distance implementation.
 */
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
