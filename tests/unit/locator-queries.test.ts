import { afterEach, describe, expect, it } from 'vitest';
import {
  closeHarness,
  createHarness,
  HealingHarness,
  setHtml,
} from '../helpers';

describe('locator queries and timeouts', () => {
  let harness: HealingHarness | undefined;

  afterEach(async () => {
    if (harness) {
      await closeHarness(harness);
      harness = undefined;
    }
  });

  it('returns Playwright-native absence values for count() and isVisible()', async () => {
    harness = await createHarness({ timeout: 1200, probeTimeout: 150 }, 'query test');
    await setHtml(harness.page, '<section><h1>Dashboard</h1></section>');

    const missing = harness.healable.locator('.status-banner');
    expect(await missing.count()).toBe(0);
    expect(await missing.isVisible()).toBe(false);
  });

  it('uses a fast probe instead of a fixed 5s wait before healing', async () => {
    harness = await createHarness({ probeTimeout: 200, timeout: 3000, fastHeal: true }, 'query test');
    await setHtml(harness.page, '<button id="next-btn" type="button">Next</button>');
    await harness.healable.locator('#next-btn').click();

    await setHtml(harness.page, '<button id="next-step" type="button">Next</button>');

    const started = Date.now();
    await harness.healable.locator('#next-btn').click();
    expect(Date.now() - started).toBeLessThan(2500);
  });

  it('honors a caller timeout for elements that appear after the probe', async () => {
    harness = await createHarness({ probeTimeout: 100, timeout: 800 }, 'query test');
    await setHtml(harness.page, '<div id="root"></div>');
    await harness.page.evaluate(() => {
      setTimeout(() => {
        const button = document.createElement('button');
        button.id = 'delayed';
        button.textContent = 'Go';
        document.getElementById('root')!.appendChild(button);
      }, 350);
    });

    await expect(
      harness.healable.locator('#delayed').click({ timeout: 2000 })
    ).resolves.toBeUndefined();
  });
});
