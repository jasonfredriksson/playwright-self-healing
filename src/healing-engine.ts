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

import type { Frame, Locator, Page } from '@playwright/test';
import { HealingConfig } from './config';
import { SnapshotStore } from './snapshot-store';
import { computeParsedSimilarity, compareTextContent, parseSnapshot } from './similarity';
import { selectorMatchesAnyNoHealPattern } from './no-heal';
import { similarTagsFor } from './tag-groups';
import { normalizeTestFile, snapshotLookupFiles } from './paths';
import { snapshotLookupSelectors } from './selector-utils';
import { redactAttributes, redactText } from './redact';
import { getRunId } from './run-id';
import {
  ElementSnapshot,
  CandidateElement,
  HealingResult,
  BoundingBox,
  ParsedSnapshot,
} from './types';

type HealScope = Page | Frame;

export class HealingEngine {
  private config: HealingConfig;
  private store: SnapshotStore;
  private healCountThisTest: number = 0;
  private capturedThisTest: Set<string> = new Set();

  constructor(config: HealingConfig, store: SnapshotStore) {
    this.config = config;
    this.store = store;
  }

  /** Reset per-test heal counter. Called at the start of each test. */
  resetTestCounter(): void {
    this.healCountThisTest = 0;
    this.capturedThisTest.clear();
  }

  /** Reset per-run heal counter. Called at the start of each test run. */
  resetRunCounter(): void {
    this.healCountThisTest = 0;
    this.capturedThisTest.clear();
    this.store.resetRunHeals(getRunId(this.config.dbPath));
  }

  /** Get current heal counts for limit checking. */
  getHealCounts(): { test: number; run: number } {
    return {
      test: this.healCountThisTest,
      run: this.store.getRunHeals(getRunId(this.config.dbPath)),
    };
  }

  /**
   * Attempt to heal a failed locator.
   */
  async attemptHeal(
    page: HealScope,
    selector: string,
    testFile: string,
    testName: string
  ): Promise<HealingResult> {
    const timestamp = new Date().toISOString();
    const portableFile = normalizeTestFile(testFile);

    if (!this.config.enabled) {
      return this.noHealResult(selector, portableFile, testName, timestamp, 'Healing is disabled.');
    }

    if (this.healCountThisTest >= this.config.maxHealsPerTest) {
      return this.noHealResult(
        selector, portableFile, testName, timestamp,
        `Per-test heal limit reached (${this.config.maxHealsPerTest}). Too many heals suggest a deeper issue.`
      );
    }

    const runId = getRunId(this.config.dbPath);
    if (this.store.getRunHeals(runId) >= this.config.maxHealsPerRun) {
      return this.noHealResult(
        selector, portableFile, testName, timestamp,
        `Per-run heal limit reached (${this.config.maxHealsPerRun}). Investigate the widespread failures.`
      );
    }

    if (this.isNoHealSelector(selector)) {
      return this.noHealResult(
        selector, portableFile, testName, timestamp,
        `Selector matches a no-heal pattern. Assertion-related selectors are never healed.`
      );
    }

    const snapshot = this.findSnapshot(testFile, testName, selector);
    if (!snapshot) {
      return this.noHealResult(
        selector, portableFile, testName, timestamp,
        'No snapshot found for this selector. The test must pass at least once before healing can work.'
      );
    }

    const candidates = await this.scanForCandidates(page, snapshot);
    if (candidates.length === 0) {
      return this.noHealResult(
        selector, portableFile, testName, timestamp,
        'No candidate elements found on the page. The element may have been completely removed.'
      );
    }

    const parsed = parseSnapshot(snapshot);
    const scored = candidates.map((candidate) => {
      const { score, breakdown } = computeParsedSimilarity(
        parsed,
        candidate,
        this.config.similarityWeights
      );
      return { candidate, score, breakdown };
    });

    scored.sort((a, b) => b.score - a.score);
    const distinctive = hasDistinctiveSignals(parsed);
    const distinguished = distinctive
      ? scored.filter((entry) => hasDistinguishingMatch(parsed, entry.candidate))
      : scored;

    if (distinctive && distinguished.length === 0) {
      const bestRejected = scored[0];
      const result: HealingResult = {
        healed: false,
        newSelector: null,
        confidence: bestRejected.score,
        needsReview: false,
        explanation:
          'Heal rejected: no candidate preserved the original text, name, placeholder, label, or test id.',
        originalSelector: selector,
        candidate: bestRejected.candidate,
        scoreBreakdown: bestRejected.breakdown,
        timestamp,
        testFile: portableFile,
        testName,
      };
      this.logEvent(result);
      return result;
    }

    distinguished.sort((a, b) => b.score - a.score);
    const best = distinguished[0];
    const runnerUp = distinguished[1];

    if (this.config.verbose) {
      console.log(`\n[Self-Healing] Candidates for "${selector}":`);
      scored.slice(0, 5).forEach((s, i) => {
        console.log(`  ${i + 1}. score=${s.score.toFixed(3)} selector="${s.candidate.selector}"`);
        console.log(`     breakdown:`, s.breakdown);
      });
    }

    if (
      runnerUp &&
      best.score >= this.config.reviewFloorThreshold &&
      best.score - runnerUp.score < this.config.minAmbiguityMargin
    ) {
      const result: HealingResult = {
        healed: false,
        newSelector: null,
        confidence: best.score,
        needsReview: false,
        explanation:
          `Ambiguous heal rejected: top candidates scored ${best.score.toFixed(3)} ` +
          `("${best.candidate.selector}") and ${runnerUp.score.toFixed(3)} ` +
          `("${runnerUp.candidate.selector}").`,
        originalSelector: selector,
        candidate: best.candidate,
        scoreBreakdown: best.breakdown,
        timestamp,
        testFile: portableFile,
        testName,
      };
      this.logEvent(result);
      return result;
    }

    const autoHeal = best.score >= this.config.confidenceThreshold;
    const needsReview =
      best.score >= this.config.reviewFloorThreshold &&
      best.score < this.config.confidenceThreshold;
    const applied = autoHeal || needsReview;

    if (!applied) {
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
        testFile: portableFile,
        testName,
      };
      this.logEvent(result);
      return result;
    }

    this.healCountThisTest++;
    this.store.incrementRunHeals(runId);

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
      testFile: portableFile,
      testName,
    };

    this.logEvent(result);
    return result;
  }

  /**
   * Capture and store the current state of an element (called on success).
   */
  async captureSnapshot(
    page: HealScope,
    selector: string,
    testFile: string,
    testName: string,
    resolvedSelector: string = selector
  ): Promise<void> {
    const portableFile = normalizeTestFile(testFile);
    const cacheKey = SnapshotStore.makeKey(portableFile, testName, selector);
    if (this.capturedThisTest.has(cacheKey)) {
      return;
    }

    try {
      await this.captureFromLocator(
        page.locator(selector).first(),
        selector,
        portableFile,
        testName,
        resolvedSelector
      );
      this.capturedThisTest.add(cacheKey);
    } catch (error) {
      if (this.config.verbose) {
        console.warn(`[Self-Healing] Failed to capture snapshot for "${selector}":`, error);
      }
    }
  }

  async captureFromLocator(
    locator: Locator,
    originalSelector: string,
    testFile: string,
    testName: string,
    resolvedSelector: string
  ): Promise<void> {
    const portableFile = normalizeTestFile(testFile);
    const cacheKey = SnapshotStore.makeKey(portableFile, testName, originalSelector);
    if (this.capturedThisTest.has(cacheKey) && resolvedSelector === originalSelector) {
      return;
    }

    const elementData = await locator.evaluate(
      (el, { depth, redact }) => {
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
        const childIndex = parent ? Array.from(parent.children).indexOf(el) : 0;
        const siblingCount = parent ? parent.children.length : 1;
        const rect = el.getBoundingClientRect();

        return {
          tagName: el.tagName.toLowerCase(),
          textContent: (el.textContent || '').trim().substring(0, 500),
          attributes: getAttributes(el),
          inputType: (el as HTMLInputElement).type || '',
          domContext: {
            parentChain: getParentChain(el, depth),
            previousSiblings: getSiblings(el, 'prev', 3),
            nextSiblings: getSiblings(el, 'next', 3),
            childIndex,
            siblingCount,
          },
          boundingBox: {
            x: rect.x + window.scrollX,
            y: rect.y + window.scrollY,
            width: rect.width,
            height: rect.height,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
          },
          ariaRole: el.getAttribute('role'),
          ariaLabel: el.getAttribute('aria-label'),
          redact,
        };
      },
      { depth: this.config.domContextDepth, redact: this.config.redactSensitiveData }
    );

    if (!elementData) return;

    const attributes = this.config.redactSensitiveData
      ? redactAttributes(elementData.attributes, elementData.tagName)
      : elementData.attributes;
    const textContent = this.config.redactSensitiveData
      ? redactText(elementData.textContent)
      : elementData.textContent;

    const snapshot: ElementSnapshot = {
      snapshotKey: SnapshotStore.makeKey(portableFile, testName, originalSelector),
      testFile: portableFile,
      testName,
      originalSelector,
      tagName: elementData.tagName,
      textContent,
      attributes: JSON.stringify(attributes),
      domContext: JSON.stringify(elementData.domContext),
      boundingBox: JSON.stringify(elementData.boundingBox),
      ariaRole: elementData.ariaRole,
      ariaLabel: elementData.ariaLabel,
      capturedAt: new Date().toISOString(),
      resolvedSelector,
    };

    this.store.upsertSnapshot(snapshot);
    this.capturedThisTest.add(cacheKey);
  }

  private findSnapshot(testFile: string, testName: string, selector: string): ElementSnapshot | null {
    for (const file of snapshotLookupFiles(testFile)) {
      for (const key of snapshotLookupSelectors(selector)) {
        const snapshot = this.store.getSnapshot(file, testName, key);
        if (snapshot) return snapshot;
      }
    }
    return null;
  }

  /**
   * Scan the current DOM for candidate elements that might match the snapshot.
   */
  private async scanForCandidates(
    page: HealScope,
    snapshot: ElementSnapshot
  ): Promise<CandidateElement[]> {
    const storedTag = snapshot.tagName;
    const storedBox = snapshot.boundingBox
      ? (JSON.parse(snapshot.boundingBox) as BoundingBox)
      : null;
    const snapshotWasEmpty = !!storedBox && storedBox.width === 0 && storedBox.height === 0;
    const tagsToSearch = similarTagsFor(storedTag);

    const candidates = await page.evaluate(
      ({ tags, storedText, storedRole, storedLabel, depth, maxCandidates, allowEmptyBoxes, redact }) => {
        const escapeCss = (value: string): string => {
          if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
            return CSS.escape(value);
          }
          return value.replace(/[^a-zA-Z0-9_-]/g, (ch) => `\\${ch}`);
        };

        const escapeAttr = (value: string): string =>
          value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

        const queryAllDeep = (root: Document | ShadowRoot | Element, selector: string): Element[] => {
          const found: Element[] = [];
          const visit = (node: Document | ShadowRoot | Element) => {
            try {
              found.push(...Array.from(node.querySelectorAll(selector)));
            } catch {
              return;
            }
            const elements = node.querySelectorAll('*');
            for (const el of Array.from(elements)) {
              if (el.shadowRoot) visit(el.shadowRoot);
            }
          };
          visit(root);
          return found;
        };

        const isUnique = (selector: string): boolean => {
          try {
            return queryAllDeep(document, selector).length === 1;
          } catch {
            return false;
          }
        };

        const isHidden = (el: Element): boolean => {
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') return true;
          if ((el as HTMLElement).hidden) return true;
          const rect = el.getBoundingClientRect();
          return rect.width === 0 && rect.height === 0;
        };

        const buildUniqueSelector = (el: Element): string | null => {
          const tag = el.tagName.toLowerCase();
          const attrs = el.attributes;
          const testId = el.getAttribute('data-testid') || el.getAttribute('data-test-id');
          if (testId) {
            const attr = el.hasAttribute('data-testid') ? 'data-testid' : 'data-test-id';
            const selector = `[${attr}="${escapeAttr(testId)}"]`;
            if (isUnique(selector)) return selector;
          }

          if (el.id) {
            const selector = `#${escapeCss(el.id)}`;
            if (isUnique(selector)) return selector;
          }

          const name = el.getAttribute('name');
          if (name) {
            const selector = `${tag}[name="${escapeAttr(name)}"]`;
            if (isUnique(selector)) return selector;
          }

          const stableAttrKeys = ['type', 'href', 'placeholder', 'aria-label', 'title'];
          for (const key of stableAttrKeys) {
            const value = el.getAttribute(key);
            if (value && value.length < 80) {
              const selector = `${tag}[${key}="${escapeAttr(value)}"]`;
              if (isUnique(selector)) return selector;
            }
          }

          const parts: string[] = [];
          let current: Element | null = el;
          while (current && current !== document.documentElement) {
            const currentTag = current.tagName.toLowerCase();
            let part = currentTag;
            if (current.id) {
              part = `#${escapeCss(current.id)}`;
              parts.unshift(part);
              const selector = parts.join(' > ');
              if (isUnique(selector)) return selector;
              break;
            }

            const parent: Element | null = current.parentElement;
            if (parent) {
              const sameTag = Array.from(parent.children).filter((child) => child.tagName === current!.tagName);
              if (sameTag.length > 1) {
                part += `:nth-of-type(${sameTag.indexOf(current) + 1})`;
              }
            }

            const classNames = Array.from(current.classList).filter((cls) => cls.length < 40).slice(0, 2);
            if (classNames.length > 0) {
              part = `${currentTag}${classNames.map((cls) => `.${escapeCss(cls)}`).join('')}`;
              if (parent) {
                const sameTag = Array.from(parent.children).filter((child) => child.tagName === current!.tagName);
                if (sameTag.length > 1) {
                  part += `:nth-of-type(${sameTag.indexOf(current) + 1})`;
                }
              }
            }

            parts.unshift(part);
            const selector = parts.join(' > ');
            if (isUnique(selector)) return selector;
            current = parent;
          }

          const fallback = parts.join(' > ');
          return fallback && isUnique(fallback) ? fallback : null;
        };

        const allElements: Element[] = [];
        for (const tag of tags) {
          allElements.push(...queryAllDeep(document, tag));
        }

        const visible = allElements.filter((el) => allowEmptyBoxes || !isHidden(el));
        const ranked = visible
          .map((el) => {
            let rank = 0;
            const text = (el.textContent || '').trim().toLowerCase();
            const target = (storedText || '').trim().toLowerCase();
            if (target && text === target) rank += 5;
            else if (target && text.includes(target)) rank += 3;
            if (storedRole && el.getAttribute('role') === storedRole) rank += 2;
            if (storedLabel && el.getAttribute('aria-label') === storedLabel) rank += 2;
            if (el.id) rank += 1;
            return { el, rank };
          })
          .sort((a, b) => b.rank - a.rank)
          .slice(0, maxCandidates);

        const results: any[] = [];
        for (const { el } of ranked) {
          const selector = buildUniqueSelector(el);
          if (!selector) continue;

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
          const rawAttrs = getAttributes(el);

          results.push({
            selector,
            tagName: el.tagName.toLowerCase(),
            textContent: (el.textContent || '').trim().substring(0, 500),
            attributes: rawAttrs,
            redact,
            domContext: {
              parentChain: getParentChain(el, depth),
              previousSiblings: getSiblings(el, 'prev', 3),
              nextSiblings: getSiblings(el, 'next', 3),
              childIndex,
              siblingCount,
            },
            boundingBox: {
              x: rect.x + window.scrollX,
              y: rect.y + window.scrollY,
              width: rect.width,
              height: rect.height,
              viewportWidth: window.innerWidth,
              viewportHeight: window.innerHeight,
            },
            ariaRole: el.getAttribute('role'),
            ariaLabel: el.getAttribute('aria-label'),
          });
        }

        return results;
      },
      {
        tags: tagsToSearch,
        storedText: snapshot.textContent,
        storedRole: snapshot.ariaRole,
        storedLabel: snapshot.ariaLabel,
        depth: this.config.domContextDepth,
        maxCandidates: this.config.maxCandidates,
        allowEmptyBoxes: snapshotWasEmpty,
        redact: this.config.redactSensitiveData,
      }
    );

    return (candidates as Array<CandidateElement & { redact?: boolean }>).map((candidate) => ({
      ...candidate,
      attributes: this.config.redactSensitiveData
        ? redactAttributes(candidate.attributes, candidate.tagName)
        : candidate.attributes,
      textContent: this.config.redactSensitiveData
        ? redactText(candidate.textContent)
        : candidate.textContent,
    }));
  }

  private isNoHealSelector(selector: string): boolean {
    return selectorMatchesAnyNoHealPattern(selector, this.config.noHealPatterns);
  }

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

    if (snapshot.tagName !== candidate.tagName) {
      lines.push(`\n⚠️ Tag changed: ${snapshot.tagName} → ${candidate.tagName}`);
    }

    const storedAttrs = JSON.parse(snapshot.attributes);
    if (storedAttrs['id'] && storedAttrs['id'] !== candidate.attributes['id']) {
      lines.push(`⚠️ ID changed: "${storedAttrs['id']}" → "${candidate.attributes['id'] || '(removed)'}"`);
    }

    return lines.join('\n');
  }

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
    this.store.pruneHealingLog(this.config.healingLogLimit);
  }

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

const DISTINCTIVE_ATTRS = ['name', 'placeholder', 'data-testid', 'data-test-id', 'aria-label'];

function hasDistinctiveSignals(parsed: ParsedSnapshot): boolean {
  if ((parsed.snapshot.textContent || '').trim()) return true;
  if (parsed.snapshot.ariaLabel) return true;
  return DISTINCTIVE_ATTRS.some((key) => !!parsed.attributes[key]);
}

function hasDistinguishingMatch(parsed: ParsedSnapshot, candidate: CandidateElement): boolean {
  if ((parsed.snapshot.textContent || '').trim()) {
    if (compareTextContent(parsed.snapshot.textContent, candidate.textContent) >= 0.8) {
      return true;
    }
  }
  if (parsed.snapshot.ariaLabel && candidate.ariaLabel === parsed.snapshot.ariaLabel) {
    return true;
  }
  return DISTINCTIVE_ATTRS.some((key) => {
    const stored = parsed.attributes[key];
    return !!stored && candidate.attributes[key] === stored;
  });
}
