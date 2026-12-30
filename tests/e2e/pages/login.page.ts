import { BasePage } from '../../../src/base-page';

export class LoginPage extends BasePage {
  get email() { return this.healablePage.locator('#email'); }
  get password() { return this.healablePage.getByLabel('Password'); }
  get submit() { return this.healablePage.locator('#login-button'); }
  get status() { return this.healablePage.locator('#status'); }
  /** Read-only status text for assertions in the spec. */
  get statusText() { return this.page.locator('#status'); }

  async goto(version: '1' | '2' = '1') {
    await this.healablePage.goto(`/login.html?v=${version}`);
  }

  async login(email: string, password: string) {
    await this.email.fill(email);
    await this.password.fill(password);
    await this.submit.click();
  }
}
