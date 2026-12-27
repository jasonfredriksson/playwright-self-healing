import { definePageObjects, expect } from 'playwright-self-healing/fixtures';
import { LoginPage } from '../pages/LoginPage';
import { DashboardPage } from '../pages/DashboardPage';

export const test = definePageObjects({
  loginPage: (healablePage) => new LoginPage(healablePage),
  dashboardPage: (healablePage) => new DashboardPage(healablePage),
});

export { expect };
