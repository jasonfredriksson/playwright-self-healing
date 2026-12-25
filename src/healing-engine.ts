/**
 * Healing Engine — the core intelligence of the self-healing framework.
 *
 * When a Playwright locator fails, this engine:
 * 1. Retrieves the last-known-good snapshot for that element
 * 2. Scans the current page DOM for candidate elements
 * 3. Scores each candidate against the snapshot
 * 4. Returns the best match if it exceeds the confidence threshold
 *
 * CRITICAL GUARDRAIL: This engine ONLY heals locator failures.
 * It never interferes with assertion logic (expect/assert).
 */

import { Page } from '@playwright/test';
import { HealingConfig } from './config';
import { SnapshotStore } from './snapshot-store';
import { computeSimilarity } from './similarity';
import { selectorMatchesAnyNoHealPattern } from './no-heal';
import {
  ElementSnapshot,
  CandidateElement,
  HealingResult,
  DOMContext,
  BoundingBox,
} from './types';

export class HealingEngine {
  private config: HealingConfig;
  private store: SnapshotStore;
  private healCountThisTest: number = 0;
  private healCountThisRun: number = 0;

  constructor(config: HealingConfig, store: SnapshotStore) {
    this.config = config;
    this.store = store;
  }

  /** Reset per-test heal counter. Called at the start of each test. */
  resetTestCounter(): void {
    this.healCountThisTest = 0;
  }

  /** Reset per-run heal counter. Called at the start of each test run. */
  resetRunCounter(): void {
    this.healCountThisRun = 0;
    this.healCountThisTest = 0;
  }

  /** Get current heal counts for limit checking. */
  getHealCounts(): { test: number; run: number } {
    return { test: this.healCountThisTest, run: this.healCountThisRun };
  }

  /**
   * Attempt to heal a failed locator.
   *
   * @param page - The current Playwright Page
   * @param selector - The original selector that failed
   * @param testFile - Current test file path
   * @param testName - Current test name
   * @returns HealingResult with the outcome
   */
  async attemptHeal(
    page: Page,
    selector: string,
    testFile: string,
    testName: string
  ): Promise<HealingResult> {
    const timestamp = new Date().toISOString();

    // ── Guardrail: Check if healing is enabled ──
    if (!this.config.enabled) {
      return this.noHealResult(selector, testFile, testName, timestamp, 'Healing is disabled.');
    }

    // ── Guardrail: Check per-test heal limit ──
    if (this.healCountThisTest >= this.config.maxHealsPerTest) {
      return this.noHealResult(
        selector, testFile, testName, timestamp,
        `Per-test heal limit reached (${this.config.maxHealsPerTest}). Too many heals suggest a deeper issue.`
      );
    }

    // ── Guardrail: Check per-run heal limit ──
    if (this.healCountThisRun >= this.config.maxHealsPerRun) {
      return this.noHealResult(
        selector, testFile, testName, timestamp,
        `Per-run heal limit reached (${this.config.maxHealsPerRun}). Investigate the widespread failures.`
      );
    }

    // ── Guardrail: Check if this selector matches no-heal patterns ──
    if (this.isNoHealSelector(selector)) {
      return this.noHealResult(
        selector, testFile, testName, timestamp,
        `Selector matches a no-heal pattern. Assertion-related selectors are never healed.`
      );
    }

    // ── Step 1: Retrieve the stored snapshot ──
    const snapshot = this.store.getSnapshot(testFile, testName, selector);
    if (!snapshot) {
      return this.noHealResult(
        selector, testFile, testName, timestamp,
        'No snapshot found for this selector. The test must pass at least once before healing can work.'
      );
    }

    // ── Step 2: Scan the current page for candidate elements ──
    const candidates = await this.scanForCandidates(page, snapshot);
    if (candidates.length === 0) {
      return this.noHealResult(
        selector, testFile, testName, timestamp,
        'No candidate elements found on the page. The element may have been completely removed.'
      );
    }

    // ── Step 3: Score each candidate ──
    const scored = candidates.map((candidate) => {
      const { score, breakdown } = computeSimilarity(
        snapshot,
        candidate,
        this.config.similarityWeights
      );
      return { candidate, score, breakdown };
    });

    // Sort by score descending
    scored.sort((a, b) => b.score - a.score);
    const best = scored[0];

    if (this.config.verbose) {
      console.log(`\n[Self-Healing] Candidates for "${selector}":`);
      scored.slice(0, 5).forEach((s, i) => {
        console.log(`  ${i + 1}. score=${s.score.toFixed(3)} selector="${s.candidate.selector}"`);
        console.log(`     breakdown:`, s.breakdown);
      });
    }

    // ── Step 4: Apply confidence thresholds ──
    const autoHeal = best.score >= this.config.confidenceThreshold;
    const needsReview =
      best.score >= this.config.reviewFloorThreshold &&
      best.score < this.config.confidenceThreshold;
    const applied = autoHeal || needsReview;

    if (!applied) {
      // Too low — don't heal at all so real bugs stay visible
      const result: HealingResult = {
        healed: false,
        newSelector: null,
        confidence: best.score,
        needsReview: false,
        explanation: this.buildExplanation(snapshot, best.candidate, best.score, false, false, best.breakdown),
        originalSelector: selector,
        candidate: best.candidate,
        scoreBreakdown: best.breakdown,
        timestamp,
        testFile,
        testName,
      };
      this.logEvent(result);
      return result;
    }

    // ── Step 5: Apply auto-heal and review-tier replacements ──
    this.healCountThisTest++;
    this.healCountThisRun++;

    const result: HealingResult = {
      healed: true,
      newSelector: best.candidate.selector,
      confidence: best.score,
      needsReview,
      explanation: this.buildExplanation(
        snapshot,
        best.candidate,
        best.score,
        autoHeal,
        needsReview,
        best.breakdown
      ),
      originalSelector: selector,
      candidate: best.candidate,
      scoreBreakdown: best.breakdown,
      timestamp,
      testFile,
      testName,
    };

    this.logEvent(result);
    return result;
  }

  /**
   * Capture and store the current state of an element (called on success).
   */
  async captureSnapshot(
    page: Page,
    selector: string,
    testFile: string,
    testName: string
  ): Promise<void> {
    try {
      const elementData = await page.locator(selector).first().evaluate(
        (el, { depth }) => {
          const getAttributes = (element: Element): Record<string, string> => {
            const attrs: Record<string, string> = {};
            for (const attr of Array.from(element.attributes)) {
              attrs[attr.name] = attr.value;
            }
            return attrs;
          };

          const getParentChain = (element: Element, maxDepth: number) => {
            const chain: { tagName: string; id: string | null; classes: string[] }[] = [];
            let current = element.parentElement;
            let d = 0;
            while (current && current !== document.body && d < maxDepth) {
              chain.push({
                tagName: current.tagName.toLowerCase(),
                id: current.id || null,
                classes: Array.from(current.classList),
              });
              current = current.parentElement;
              d++;
            }
            return chain;
          };

          const getSiblings = (element: Element, direction: 'prev' | 'next', count: number) => {
            const siblings: { tagName: string; textContent: string; id: string | null }[] = [];
            let current: Element | null = direction === 'prev'
              ? element.previousElementSibling
              : element.nextElementSibling;
            let i = 0;
            while (current && i < count) {
              siblings.push({
                tagName: current.tagName.toLowerCase(),
                textContent: (current.textContent || '').trim().substring(0, 100),
                id: current.id || null,
              });
              current = direction === 'prev'
                ? current.previousElementSibling
                : current.nextElementSibling;
              i++;
            }
            return siblings;
          };

          const parent = el.parentElement;
          const childIndex = parent
            ? Array.from(parent.children).indexOf(el)
            : 0;
          const siblingCount = parent ? parent.children.length : 1;

          const rect = el.getBoundingClientRect();

          return {
            tagName: el.tagName.toLowerCase(),
            textContent: (el.textContent || '').trim().substring(0, 500),
            attributes: getAttributes(el),
            domContext: {
              parentChain: getParentChain(el, depth),
              previousSiblings: getSiblings(el, 'prev', 3),
              nextSiblings: getSiblings(el, 'next', 3),
              childIndex,
              siblingCount,
            },
            boundingBox: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
            ariaRole: el.getAttribute('role'),
            ariaLabel: el.getAttribute('aria-label'),
          };
        },
        { depth: this.config.domContextDepth }
      );

      if (!elementData) return;

      const snapshot: ElementSnapshot = {
        snapshotKey: SnapshotStore.makeKey(testFile, testName, selector),
        testFile,
        testName,
        originalSelector: selector,
        tagName: elementData.tagName,
        textContent: elementData.textContent,
        attributes: JSON.stringify(elementData.attributes),
        domContext: JSON.stringify(elementData.domContext),
        boundingBox: JSON.stringify(elementData.boundingBox),
        ariaRole: elementData.ariaRole,
        ariaLabel: elementData.ariaLabel,
        capturedAt: new Date().toISOString(),
        resolvedSelector: selector,
      };

      this.store.upsertSnapshot(snapshot);
    } catch (error) {
      // Snapshot capture should never break tests
      if (this.config.verbose) {
        console.warn(`[Self-Healing] Failed to capture snapshot for "${selector}":`, error);
      }
    }
  }

  /**
   * Scan the current DOM for candidate elements that might match the snapshot.
   * Uses a broad strategy: filter by tag name, then refine.
   */
  private async scanForCandidates(
    page: Page,
    snapshot: ElementSnapshot
  ): Promise<CandidateElement[]> {
    const storedAttrs = JSON.parse(snapshot.attributes) as Record<string, string>;
    const storedTag = snapshot.tagName;

    const candidates = await page.evaluate(
      ({ tag, storedText, depth }) => {
        const results: any[] = [];
        // Broader search: same tag + similar tags
        const similarTags: Record<string, string[]> = {
          'div': ['section', 'article', 'main', 'aside'],
          'section': ['div', 'article', 'main', 'aside'],
          'a': ['button'],
          'button': ['a', 'input'],
          'input': ['textarea'],
          'span': ['label', 'p'],
          'label': ['span', 'p'],
        };

        const tagsToSearch = [tag, ...(similarTags[tag] || [])];
        const allElements: Element[] = [];

        for (const t of tagsToSearch) {
          allElements.push(...Array.from(document.querySelectorAll(t)));
        }

        // Limit scan to a reasonable number
        const maxCandidates = 200;
        const elements = allElements.slice(0, maxCandidates);

        for (let idx = 0; idx < elements.length; idx++) {
          const el = elements[idx];

          const getAttributes = (element: Element): Record<string, string> => {
            const attrs: Record<string, string> = {};
            for (const attr of Array.from(element.attributes)) {
              attrs[attr.name] = attr.value;
            }
            return attrs;
          };

          const getParentChain = (element: Element, maxD: number) => {
            const chain: { tagName: string; id: string | null; classes: string[] }[] = [];
            let current = element.parentElement;
            let d = 0;
            while (current && current !== document.body && d < maxD) {
              chain.push({
                tagName: current.tagName.toLowerCase(),
                id: current.id || null,
                classes: Array.from(current.classList),
              });
              current = current.parentElement;
              d++;
            }
            return chain;
          };

          const getSiblings = (element: Element, direction: 'prev' | 'next', count: number) => {
            const siblings: { tagName: string; textContent: string; id: string | null }[] = [];
            let current: Element | null = direction === 'prev'
              ? element.previousElementSibling
              : element.nextElementSibling;
            let i = 0;
            while (current && i < count) {
              siblings.push({
                tagName: current.tagName.toLowerCase(),
                textContent: (current.textContent || '').trim().substring(0, 100),
                id: current.id || null,
              });
              current = direction === 'prev'
                ? current.previousElementSibling
                : current.nextElementSibling;
              i++;
            }
            return siblings;
          };

          const parent = el.parentElement;
          const childIndex = parent ? Array.from(parent.children).indexOf(el) : 0;
          const siblingCount = parent ? parent.children.length : 1;
          const rect = el.getBoundingClientRect();
          const attrs = getAttributes(el);

          // Build a unique selector for this candidate
          let selector = el.tagName.toLowerCase();
          if (attrs['data-testid']) {
            selector = `[data-testid="${attrs['data-testid']}"]`;
          } else if (attrs['data-test-id']) {
            selector = `[data-test-id="${attrs['data-test-id']}"]`;
          } else if (attrs['id']) {
            selector = `#${attrs['id']}`;
          } else if (attrs['name']) {
            selector = `${el.tagName.toLowerCase()}[name="${attrs['name']}"]`;
          } else {
            // Try stable unique attributes before falling back to positional selector
            const stableAttrKeys = ['ng-click', 'data-ng-click', 'type', 'href', 'value'];
            const stableAttr = stableAttrKeys.find(k => attrs[k] && attrs[k].length < 80);
            if (stableAttr) {
              selector = `${el.tagName.toLowerCase()}[${stableAttr}="${attrs[stableAttr]}"]`;
            } else if (parent) {
              // Build positional selector with parent classes for specificity
              const sameTagSiblings = Array.from(parent.children).filter(
                (c) => c.tagName === el.tagName
              );
              const nthIndex = sameTagSiblings.indexOf(el) + 1;
              let parentSelector: string;
              if (parent.id) {
                parentSelector = `#${parent.id}`;
              } else if (parent.classList && parent.classList.length > 0) {
                const firstClass = Array.from(parent.classList)[0];
                parentSelector = `${parent.tagName.toLowerCase()}.${firstClass}`;
              } else {
                parentSelector = parent.tagName.toLowerCase();
              }
              selector = `${parentSelector} > ${el.tagName.toLowerCase()}:nth-of-type(${nthIndex})`;
            }
          }

          results.push({
            selector,
            tagName: el.tagName.toLowerCase(),
            textContent: (el.textContent || '').trim().substring(0, 500),
            attributes: attrs,
            domContext: {
              parentChain: getParentChain(el, depth),
              previousSiblings: getSiblings(el, 'prev', 3),
              nextSiblings: getSiblings(el, 'next', 3),
              childIndex,
              siblingCount,
            },
            boundingBox: {
              x: rect.x,
              y: rect.y,
              width: rect.width,
              height: rect.height,
            },
            ariaRole: el.getAttribute('role'),
            ariaLabel: el.getAttribute('aria-label'),
          });
        }

        return results;
      },
      { tag: storedTag, storedText: snapshot.textContent, depth: this.config.domContextDepth }
    );

    return candidates as CandidateElement[];
  }

  /** Check if a selector matches any no-heal pattern. */
  private isNoHealSelector(selector: string): boolean {
    return selectorMatchesAnyNoHealPattern(selector, this.config.noHealPatterns);
  }

  /** Build a human-readable explanation of the healing decision. */
  private buildExplanation(
    snapshot: ElementSnapshot,
    candidate: CandidateElement,
    score: number,
    healed: boolean,
    needsReview: boolean,
    breakdown: any
  ): string {
    const lines: string[] = [];

    if (healed) {
      lines.push(`✅ HEALED (confidence: ${(score * 100).toFixed(1)}%)`);
    } else if (needsReview) {
      lines.push(`⚠️ NEEDS REVIEW (confidence: ${(score * 100).toFixed(1)}%)`);
    } else {
      lines.push(`❌ NOT HEALED (confidence: ${(score * 100).toFixed(1)}%)`);
    }

    lines.push(`Original selector: ${snapshot.originalSelector}`);
    lines.push(`Best candidate: ${candidate.selector}`);
    lines.push('');
    lines.push('Score breakdown:');
    lines.push(`  Text content:    ${(breakdown.textContent * 100).toFixed(1)}%`);
    lines.push(`  Tag name:        ${(breakdown.tagName * 100).toFixed(1)}%`);
    lines.push(`  Attributes:      ${(breakdown.attributes * 100).toFixed(1)}%`);
    lines.push(`  DOM structure:   ${(breakdown.structure * 100).toFixed(1)}%`);
    lines.push(`  Visual position: ${(breakdown.visualPosition * 100).toFixed(1)}%`);
    lines.push(`  ARIA:            ${(breakdown.ariaRole * 100).toFixed(1)}%`);

    // Note specific changes
    if (snapshot.tagName !== candidate.tagName) {
      lines.push(`\n⚠️ Tag changed: ${snapshot.tagName} → ${candidate.tagName}`);
    }

    const storedAttrs = JSON.parse(snapshot.attributes);
    if (storedAttrs['id'] && storedAttrs['id'] !== candidate.attributes['id']) {
      lines.push(`⚠️ ID changed: "${storedAttrs['id']}" → "${candidate.attributes['id'] || '(removed)'}"`);
    }

    return lines.join('\n');
  }

  /** Log the healing event to the store. */
  private logEvent(result: HealingResult): void {
    this.store.logHealingEvent({
      testFile: result.testFile,
      testName: result.testName,
      originalSelector: result.originalSelector,
      healedSelector: result.newSelector,
      confidence: result.confidence,
      needsReview: result.needsReview,
      healed: result.healed,
      explanation: result.explanation,
      scoreBreakdown: JSON.stringify(result.scoreBreakdown),
    });
  }

  /** Create a "no heal" result. */
  private noHealResult(
    selector: string,
    testFile: string,
    testName: string,
    timestamp: string,
    explanation: string
  ): HealingResult {
    return {
      healed: false,
      newSelector: null,
      confidence: 0,
      needsReview: false,
      explanation,
      originalSelector: selector,
      candidate: null,
      scoreBreakdown: null,
      timestamp,
      testFile,
      testName,
    };
  }
}
