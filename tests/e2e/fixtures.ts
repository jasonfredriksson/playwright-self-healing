import { definePageObjects, expect } from '../../src/fixtures';
import { LoginPage } from './pages/login.page';

export const test = definePageObjects({
  loginPage: (healablePage) => new LoginPage(healablePage),
});

export { expect };
