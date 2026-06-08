/**
 * Example: Self-healing login tests.
 *
 * These tests demonstrate the three key patterns:
 *
 * 1. healablePage.locator() — self-healing element interactions
 * 2. expect() with resolved() — assertions that are NEVER healed
 * 3. healablePage.page — raw Playwright Page for non-healing operations
 */

import { test, expect } from 'playwright-self-healing/fixtures';

test.describe('Login Flow', () => {

  test('should log in successfully', async ({ healablePage }) => {
    await healablePage.goto('/login');

    // ── Self-healing locators ──
    // If these IDs change due to a refactor, the framework
    // automatically finds the correct elements.
    await healablePage.locator('#email-input').fill('user@company.com');
    await healablePage.locator('#password-input').fill('MyPassword123');
    await healablePage.locator('#login-button').click();

    // ── Assertions — NEVER healed ──
    // If the welcome message text changes, this fails as a real bug.
    // Use .resolved() to get the underlying Playwright Locator for expect().
    const welcome = healablePage.locator('.welcome-banner');
    await expect(await welcome.resolved()).toContainText('Welcome back');

    // You can also assert against the raw page
    await expect(healablePage.page).toHaveURL(/dashboard/);
  });

  test('should show validation errors', async ({ healablePage }) => {
    await healablePage.goto('/login');

    // Submit empty form
    await healablePage.locator('#login-button').click();

    // These assertions verify real behavior — a bug here should fail the test
    const emailError = healablePage.locator('[data-testid="email-error"]');
    await expect(await emailError.resolved()).toHaveText('Email is required');

    const passwordError = healablePage.locator('[data-testid="password-error"]');
    await expect(await passwordError.resolved()).toHaveText('Password is required');
  });

  test('should navigate with role-based selectors', async ({ healablePage }) => {
    await healablePage.goto('/dashboard');

    // Shorthand methods — all self-healing
    await healablePage.getByRole('link', { name: 'Settings' }).click();
    await expect(healablePage.page).toHaveURL(/settings/);

    await healablePage.getByTestId('nav-profile').click();
    await expect(healablePage.page).toHaveURL(/profile/);
  });
});
