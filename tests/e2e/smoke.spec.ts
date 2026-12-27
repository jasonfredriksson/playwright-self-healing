import { test, expect } from '../../src/fixtures';

test('browser smoke: role locator and healing fixture load', async ({ healablePage }) => {
  await healablePage.goto('/login.html?v=1');
  await expect(healablePage.getByRole('button', { name: 'Sign in' }).count()).resolves.toBe(1);
});
