import { expect } from '@playwright/test';
import { BasePage } from 'playwright-self-healing';

export class DashboardPage extends BasePage {
  get settingsLink() { return this.healablePage.getByRole('link', { name: 'Settings' }); }
  get profileLink() { return this.healablePage.getByRole('link', { name: 'Profile' }); }

  async goto() {
    await this.healablePage.goto('/dashboard');
  }

  async openSettings() {
    await this.settingsLink.click();
  }

  async openProfile() {
    await this.profileLink.click();
  }

  async expectOnDashboard() {
    await expect(this.page).toHaveURL(/\/dashboard$/);
  }

  async expectOnSettings() {
    await expect(this.page).toHaveURL(/\/settings$/);
  }

  async expectOnProfile() {
    await expect(this.page).toHaveURL(/\/profile$/);
  }
}
