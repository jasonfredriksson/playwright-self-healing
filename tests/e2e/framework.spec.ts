// Framework-level tests. User-facing examples should live in a page object —
// this spec exercises HealablePage APIs directly (frames, shadow DOM) that
// the POM layer wraps.
import { test, expect } from '../../src/fixtures';

test.describe('HealablePage framework surface', () => {
  test('heals a shadow DOM control and can query a frame', async ({ healablePage }) => {
    await healablePage.goto('/login.html?v=1');
    await healablePage.locator('#help-btn').click();

    await healablePage.goto('/login.html?v=2');
    await healablePage.locator('#help-btn').click();
    expect(healablePage.getEvents().some((event) => event.healedSelector === '#help-btn-new')).toBe(true);

    const frameButton = await healablePage.frameLocator('#help-frame').locator('#frame-help');
    await expect(frameButton.innerText()).resolves.toBe('Frame help');
  });
});
