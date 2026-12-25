import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../src/config';
import { computeSimilarity } from '../../src/similarity';
import { CandidateElement, ElementSnapshot } from '../../src/types';

function snapshot(overrides: Partial<ElementSnapshot> = {}): ElementSnapshot {
  return {
    snapshotKey: 'file::test::#submit',
    testFile: 'file',
    testName: 'test',
    originalSelector: '#submit',
    tagName: 'button',
    textContent: 'Submit order',
    attributes: JSON.stringify({ id: 'submit', type: 'submit', name: 'submit' }),
    domContext: JSON.stringify({
      parentChain: [{ tagName: 'form', id: 'checkout', classes: ['checkout-form'] }],
      previousSiblings: [],
      nextSiblings: [],
      childIndex: 0,
      siblingCount: 1,
    }),
    boundingBox: JSON.stringify({ x: 100, y: 200, width: 120, height: 40 }),
    ariaRole: 'button',
    ariaLabel: 'Submit order',
    capturedAt: new Date().toISOString(),
    resolvedSelector: '#submit',
    ...overrides,
  };
}

function candidate(overrides: Partial<CandidateElement> = {}): CandidateElement {
  return {
    selector: '#submit',
    tagName: 'button',
    textContent: 'Submit order',
    attributes: { id: 'submit', type: 'submit', name: 'submit' },
    domContext: {
      parentChain: [{ tagName: 'form', id: 'checkout', classes: ['checkout-form'] }],
      previousSiblings: [],
      nextSiblings: [],
      childIndex: 0,
      siblingCount: 1,
    },
    boundingBox: { x: 100, y: 200, width: 120, height: 40 },
    ariaRole: 'button',
    ariaLabel: 'Submit order',
    ...overrides,
  };
}

describe('computeSimilarity', () => {
  it('scores an identical element near 1.0', () => {
    const { score, breakdown } = computeSimilarity(
      snapshot(),
      candidate(),
      DEFAULT_CONFIG.similarityWeights
    );

    expect(score).toBeGreaterThan(0.95);
    expect(breakdown.textContent).toBe(1);
    expect(breakdown.tagName).toBe(1);
    expect(breakdown.weighted).toBe(score);
  });

  it('still scores highly when only the id changes', () => {
    const { score } = computeSimilarity(
      snapshot(),
      candidate({
        selector: '#submit-order',
        attributes: { id: 'submit-order', type: 'submit', name: 'submit' },
      }),
      DEFAULT_CONFIG.similarityWeights
    );

    expect(score).toBeGreaterThan(0.75);
  });

  it('scores unrelated elements below the review floor', () => {
    const { score } = computeSimilarity(
      snapshot(),
      candidate({
        selector: '#cancel',
        tagName: 'a',
        textContent: 'Back to catalog',
        attributes: { id: 'cancel', href: '/catalog' },
        ariaRole: 'link',
        ariaLabel: 'Back to catalog',
        boundingBox: { x: 800, y: 20, width: 80, height: 20 },
        domContext: {
          parentChain: [{ tagName: 'nav', id: 'top', classes: ['nav'] }],
          previousSiblings: [],
          nextSiblings: [],
          childIndex: 2,
          siblingCount: 4,
        },
      }),
      DEFAULT_CONFIG.similarityWeights
    );

    expect(score).toBeLessThan(DEFAULT_CONFIG.reviewFloorThreshold);
  });

  it('gives partial credit for similar tags such as button and anchor', () => {
    const { breakdown } = computeSimilarity(
      snapshot(),
      candidate({ tagName: 'a' }),
      DEFAULT_CONFIG.similarityWeights
    );

    expect(breakdown.tagName).toBe(0.5);
  });
});
