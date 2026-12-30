import { test, expect } from './fixtures';

test.describe('Login Flow', () => {
  test('signs in successfully', async ({ loginPage, dashboardPage }) => {
    await loginPage.navigate();
    await loginPage.login('user@company.com', 'MyPassword123');

    await expect(dashboardPage.page).toHaveURL(/\/dashboard$/);
    await expect(loginPage.welcomeBanner).toContainText('Welcome back');
  });

  test('shows validation errors when fields are empty', async ({ loginPage }) => {
    await loginPage.navigate();
    await loginPage.submitEmptyForm();

    await expect(loginPage.emailError).toBeVisible();
    await expect(loginPage.passwordError).toBeVisible();
  });

  test('navigates from the dashboard', async ({ dashboardPage }) => {
    await dashboardPage.goto();
    await dashboardPage.openSettings();
    await expect(dashboardPage.page).toHaveURL(/\/settings$/);

    await dashboardPage.goto();
    await dashboardPage.openProfile();
    await expect(dashboardPage.page).toHaveURL(/\/profile$/);
  });
});
