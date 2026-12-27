import type { HealablePage } from '../../../src/healable-page';

export class LoginPage {
  constructor(private readonly healablePage: HealablePage) {}

  email() {
    return this.healablePage.locator('#email');
  }

  password() {
    return this.healablePage.getByLabel('Password');
  }

  submit() {
    return this.healablePage.locator('#login-button');
  }

  status() {
    return this.healablePage.locator('#status');
  }

  async goto(version: '1' | '2' = '1') {
    await this.healablePage.goto(`/login.html?v=${version}`);
  }

  async login(email: string, password: string) {
    await this.email().fill(email);
    await this.password().fill(password);
    await this.submit().click();
  }
}
