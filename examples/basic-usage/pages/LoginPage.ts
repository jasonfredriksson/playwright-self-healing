import { BasePage } from 'playwright-self-healing';

/**
 * LoginPage — every locator is declared inside the page object.
 * Tests call action methods (navigate, login) and assert on the exposed
 * read-only locators (welcomeBanner, emailError, passwordError).
 */
export class LoginPage extends BasePage {
  // Interactive — self-healing locators used by action methods
  get emailInput() { return this.healablePage.getByLabel('Email'); }
  get passwordInput() { return this.healablePage.getByLabel('Password'); }
  get submitButton() { return this.healablePage.getByRole('button', { name: 'Sign in' }); }

  // Read-only — plain Playwright locators for assertions (never healed)
  get welcomeBanner() { return this.page.getByRole('status'); }
  get emailError() { return this.page.getByText('Email is required'); }
  get passwordError() { return this.page.getByText('Password is required'); }

  async navigate() {
    await this.healablePage.goto('/login');
  }

  async login(email: string, password: string) {
    await this.emailInput.fill(email);
    await this.passwordInput.fill(password);
    await this.submitButton.click();
  }

  async submitEmptyForm() {
    await this.submitButton.click();
  }

}
