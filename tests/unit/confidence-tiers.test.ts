import { afterEach, describe, expect, it } from 'vitest';
import {
  closeHarness,
  createHarness,
  HealingHarness,
  setHtml,
} from '../helpers';

describe('confidence tiers', () => {
  let harness: HealingHarness | undefined;

  afterEach(async () => {
    if (harness) {
      await closeHarness(harness);
      harness = undefined;
    }
  });

  it('auto-heals when confidence meets the threshold', async () => {
    harness = await createHarness({}, 'tier test');
    await setHtml(
      harness.page,
      '<form id="login"><button id="submit-btn" type="submit">Sign in</button></form>'
    );
    await harness.engine.captureSnapshot(
      harness.page,
      '#submit-btn',
      'tests/integration.test.ts',
      'tier test'
    );

    await setHtml(
      harness.page,
      '<form id="login"><button id="login-submit" type="submit">Sign in</button></form>'
    );

    const result = await harness.engine.attemptHeal(
      harness.page,
      '#submit-btn',
      'tests/integration.test.ts',
      'tier test'
    );

    expect(result.healed).toBe(true);
    expect(result.needsReview).toBe(false);
    expect(result.confidence).toBeGreaterThanOrEqual(harness.config.confidenceThreshold);
    expect(result.newSelector).toBeTruthy();
  });

  it('marks medium-confidence matches as needs-review and still heals them', async () => {
    harness = await createHarness(
      { confidenceThreshold: 0.99, reviewFloorThreshold: 0.4 },
      'tier test'
    );
    await setHtml(
      harness.page,
      '<main><button id="save-btn" type="button">Save changes</button></main>'
    );
    await harness.engine.captureSnapshot(
      harness.page,
      '#save-btn',
      'tests/integration.test.ts',
      'tier test'
    );

    await setHtml(
      harness.page,
      '<main><button id="save-changes" type="button">Save changes</button></main>'
    );

    const result = await harness.engine.attemptHeal(
      harness.page,
      '#save-btn',
      'tests/integration.test.ts',
      'tier test'
    );

    expect(result.healed).toBe(true);
    expect(result.needsReview).toBe(true);
    expect(result.confidence).toBeGreaterThanOrEqual(0.4);
    expect(result.confidence).toBeLessThan(0.99);
  });

  it('rejects low-confidence matches so real bugs are not masked', async () => {
    harness = await createHarness(
      { reviewFloorThreshold: 0.95, confidenceThreshold: 0.99 },
      'tier test'
    );
    await setHtml(harness.page, '<button id="pay-btn" type="submit">Pay now</button>');
    await harness.engine.captureSnapshot(
      harness.page,
      '#pay-btn',
      'tests/integration.test.ts',
      'tier test'
    );

    await setHtml(harness.page, '<a id="help-link" href="/help">Contact support</a>');

    const result = await harness.engine.attemptHeal(
      harness.page,
      '#pay-btn',
      'tests/integration.test.ts',
      'tier test'
    );

    expect(result.healed).toBe(false);
    expect(result.needsReview).toBe(false);
    expect(result.newSelector).toBeNull();
    expect(result.confidence).toBeLessThan(0.95);
  });
});
