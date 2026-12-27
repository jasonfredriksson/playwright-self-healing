import { test } from './fixtures';

test.describe('Login Flow', () => {
  test('signs in successfully', async ({ loginPage, dashboardPage }) => {
    await loginPage.navigate();
    await loginPage.login('user@company.com', 'MyPassword123');

    await dashboardPage.expectOnDashboard();
    await loginPage.expectWelcome();
  });

  test('shows validation errors when fields are empty', async ({ loginPage }) => {
    await loginPage.navigate();
    await loginPage.submitEmptyForm();

    await loginPage.expectValidationErrors();
  });

  test('navigates from the dashboard', async ({ dashboardPage }) => {
    await dashboardPage.goto();
    await dashboardPage.openSettings();
    await dashboardPage.expectOnSettings();

    await dashboardPage.goto();
    await dashboardPage.openProfile();
    await dashboardPage.expectOnProfile();
  });
});
