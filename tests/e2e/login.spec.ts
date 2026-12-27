import { test, expect } from './fixtures';

test.describe('Login page object', () => {
  test('signs in with stable selectors', async ({ loginPage }) => {
    await loginPage.goto('1');
    await loginPage.login('user@example.com', 'secret');
    await expect(loginPage.status.asLocator()).toHaveText('Welcome back');
  });

  test('heals renamed login controls on the next run', async ({ loginPage, healablePage }) => {
    await loginPage.goto('1');
    await loginPage.email.fill('seed@example.com');
    await loginPage.submit.click();

    await loginPage.goto('2');
    await loginPage.email.fill('user@example.com');
    await loginPage.submit.click();
    await expect(loginPage.status.asLocator()).toBeVisible();
    expect(healablePage.getEvents().some((event) => event.healed)).toBe(true);
  });
});
