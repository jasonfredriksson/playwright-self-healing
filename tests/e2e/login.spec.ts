import { test, expect } from '../../src/fixtures';
import { LoginPage } from './pages/login.page';

test.describe('Login page object', () => {
  test('signs in with stable selectors', async ({ healablePage }) => {
    const login = new LoginPage(healablePage);
    await login.goto('1');
    await login.login('user@example.com', 'secret');
    await expect(await login.status().resolved()).toHaveText('Welcome back');
  });

  test('heals renamed login controls on the next run', async ({ healablePage }) => {
    const login = new LoginPage(healablePage);
    await login.goto('1');
    await login.email().fill('seed@example.com');
    await login.submit().click();

    await login.goto('2');
    await login.email().fill('user@example.com');
    await login.submit().click();
    await expect(await login.status().resolved()).toBeVisible();
    expect(healablePage.getEvents().some((event) => event.healed)).toBe(true);
  });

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
