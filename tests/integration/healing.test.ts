import { afterEach, describe, expect, it } from 'vitest';
import {
  closeHarness,
  createHarness,
  HealingHarness,
  setHtml,
} from '../helpers';

describe('Playwright healing integration', () => {
  let harness: HealingHarness | undefined;

  afterEach(async () => {
    if (harness) {
      await closeHarness(harness);
      harness = undefined;
    }
  });

  it('auto-heals a renamed button and lets the test continue', async () => {
    harness = await createHarness({}, 'auto heal');
    await setHtml(
      harness.page,
      '<form id="login"><button id="submit-btn" type="submit">Sign in</button></form>'
    );

    await harness.healable.locator('#submit-btn').click();

    await setHtml(
      harness.page,
      '<form id="login"><button id="login-submit" type="submit">Sign in</button></form>'
    );

    await harness.healable.locator('#submit-btn').click();
    const events = harness.healable.getEvents();
    expect(events).toHaveLength(1);
    expect(events[0].healed).toBe(true);
    expect(events[0].needsReview).toBe(false);
    expect(events[0].confidence).toBeGreaterThanOrEqual(harness.config.confidenceThreshold);
  });

  it('applies review-tier heals, records them, and continues by default', async () => {
    harness = await createHarness(
      { confidenceThreshold: 0.99, reviewFloorThreshold: 0.4 },
      'review heal'
    );
    await setHtml(
      harness.page,
      '<main><button id="save-btn" type="button">Save changes</button></main>'
    );
    await harness.healable.locator('#save-btn').click();

    await setHtml(
      harness.page,
      '<main><button id="save-changes" type="button">Save changes</button></main>'
    );

    await expect(harness.healable.locator('#save-btn').click()).resolves.toBeUndefined();
    const events = harness.healable.getEvents();
    expect(events).toHaveLength(1);
    expect(events[0].healed).toBe(true);
    expect(events[0].needsReview).toBe(true);
    expect(events[0].confidence).toBeGreaterThanOrEqual(0.4);
    expect(events[0].confidence).toBeLessThan(0.99);
  });

  it('fails review-tier heals when failOnReview is enabled', async () => {
    harness = await createHarness(
      { confidenceThreshold: 0.99, reviewFloorThreshold: 0.4, failOnReview: true },
      'strict review'
    );
    await setHtml(harness.page, '<button id="save-btn" type="button">Save changes</button>');
    await harness.healable.locator('#save-btn').click();

    await setHtml(harness.page, '<button id="save-changes" type="button">Save changes</button>');

    await expect(harness.healable.locator('#save-btn').click()).rejects.toThrow(/needs manual review/i);
    expect(harness.healable.getEvents()[0].needsReview).toBe(true);
  });

  it('rejects low-confidence matches so real bugs still fail', async () => {
    harness = await createHarness(
      { reviewFloorThreshold: 0.95, confidenceThreshold: 0.99, timeout: 1500, probeTimeout: 200 },
      'reject heal'
    );
    await setHtml(
      harness.page,
      '<button id="pay-btn" type="submit">Pay now</button>'
    );
    await harness.healable.locator('#pay-btn').click();

    await setHtml(
      harness.page,
      '<a id="help-link" href="/help">Contact support</a>'
    );

    await expect(harness.healable.locator('#pay-btn').click()).rejects.toThrow(/Could not heal locator/);
    const events = harness.healable.getEvents();
    expect(events[0].healed).toBe(false);
    expect(events[0].needsReview).toBe(false);
  });

  it('returns 0 and false for absent elements instead of throwing', async () => {
    harness = await createHarness({ timeout: 1500, probeTimeout: 200 }, 'absence queries');
    await setHtml(harness.page, '<div id="app"><p>Ready</p></div>');

    await expect(harness.healable.locator('#missing-banner').count()).resolves.toBe(0);
    await expect(harness.healable.locator('#missing-banner').isVisible()).resolves.toBe(false);
    await expect(harness.healable.locator('#missing-banner').isHidden()).resolves.toBe(true);
  });

  it('matches getByRole names expressed as case-insensitive regular expressions', async () => {
    harness = await createHarness({}, 'regexp role');
    await setHtml(harness.page, '<button type="button">Sign In</button>');

    await expect(
      harness.healable.getByRole('button', { name: /sign in/i }).count()
    ).resolves.toBe(1);
    await harness.healable.getByRole('button', { name: /sign in/i }).click();
  });

  it('heals #checkout-btn instead of treating it as a no-heal assertion selector', async () => {
    harness = await createHarness({}, 'checkout heal');
    await setHtml(
      harness.page,
      '<button id="checkout-btn" type="button">Checkout</button>'
    );
    await harness.healable.locator('#checkout-btn').click();

    await setHtml(
      harness.page,
      '<button id="checkout-submit" type="button">Checkout</button>'
    );

    await harness.healable.locator('#checkout-btn').click();
    expect(harness.healable.getEvents()[0].healed).toBe(true);
  });

  it('heals a broken locator promptly with default timeout settings', async () => {
    harness = await createHarness(
      { probeTimeout: 200, healGraceTimeout: 300, timeout: 30000 },
      'prompt heal'
    );
    await setHtml(
      harness.page,
      '<button id="continue-btn" type="button">Continue</button>'
    );
    await harness.healable.locator('#continue-btn').click();

    await setHtml(
      harness.page,
      '<button id="continue-next" type="button">Continue</button>'
    );

    const started = Date.now();
    await harness.healable.locator('#continue-btn').click();
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(2500);
    expect(elapsed).toBeLessThan(30000);
    expect(harness.healable.getEvents()[0].healed).toBe(true);
  });

  it('honors a configured timeout for elements that appear after the probe window', async () => {
    harness = await createHarness({ probeTimeout: 150, timeout: 2500 }, 'slow element');
    await setHtml(harness.page, '<div id="app"></div>');
    await harness.page.evaluate(() => {
      setTimeout(() => {
        const button = document.createElement('button');
        button.id = 'late-btn';
        button.textContent = 'Ready';
        document.getElementById('app')!.appendChild(button);
      }, 600);
    });

    await expect(harness.healable.locator('#late-btn').click()).resolves.toBeUndefined();
  });
});
