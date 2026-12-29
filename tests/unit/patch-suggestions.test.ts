import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  buildSuggestedPatch,
  findLocatorDeclaration,
  healedSelectorToExpression,
} from '../../src/patch-suggestions';

const dirs: string[] = [];
function project(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psh-patch-'));
  dirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}

afterEach(() => {
  while (dirs.length) fs.rmSync(dirs.pop()!, { recursive: true, force: true });
});

const LOGIN_PAGE = [
  "import { BasePage } from 'playwright-self-healing';",
  '',
  'export class LoginPage extends BasePage {',
  "  get emailInput() { return this.healablePage.getByLabel('Email'); }",
  "  get submitButton() { return this.healablePage.getByRole('button', { name: 'Sign in' }); }",
  '  get loginButton() { return this.healablePage.locator("#login-btn"); }',
  '  get helpLink() { return this.healablePage.getByText(/help/i); }',
  "  get deleteButtons() { return this.healablePage.locator('table').getByRole('button', { name: 'Delete' }); }",
  '}',
  '',
].join('\n');

describe('healedSelectorToExpression', () => {
  it('maps stable attributes to accessible locators and falls back to locator()', () => {
    expect(healedSelectorToExpression('[data-testid="save"]')).toBe("getByTestId('save')");
    expect(healedSelectorToExpression('[data-test-id="save"]')).toBe("getByTestId('save')");
    expect(healedSelectorToExpression('[aria-label="Close"]')).toBe("getByLabel('Close')");
    expect(healedSelectorToExpression('#submit-new')).toBe("locator('#submit-new')");
    expect(healedSelectorToExpression("button[name=\"it's\"]")).toBe(`locator('button[name="it\\'s"]')`);
  });
});

describe('suggested page-object patches', () => {
  it('locates a getByRole declaration and writes a unified diff', () => {
    const root = project({ 'pages/LoginPage.ts': LOGIN_PAGE });
    const patch = buildSuggestedPatch(
      {
        testFile: 'tests/login.spec.ts',
        originalSelector: 'getByRole("button", name="Sign in")',
        healedSelector: '#submit-new',
        healed: true,
      },
      root
    );
    expect(patch.located).toBe(true);
    expect(patch.file).toBe('pages/LoginPage.ts');
    expect(patch.line).toBe(5);
    expect(patch.oldLocator).toBe('getByRole("button", name="Sign in")');
    expect(patch.newLocator).toBe('#submit-new');
    expect(patch.diff).toContain('--- a/pages/LoginPage.ts');
    expect(patch.diff).toContain('+++ b/pages/LoginPage.ts');
    expect(patch.diff).toContain('@@ -4,3 +4,3 @@');
    expect(patch.diff).toContain("-  get submitButton() { return this.healablePage.getByRole('button', { name: 'Sign in' }); }");
    expect(patch.diff).toContain("+  get submitButton() { return this.healablePage.locator('#submit-new'); }");
    expect(patch.suggestion).toContain('pages/LoginPage.ts line 5');
  });

  it('replaces a raw selector and can switch to getByTestId', () => {
    const root = project({ 'pages/LoginPage.ts': LOGIN_PAGE });
    const patch = buildSuggestedPatch(
      { testFile: 'tests/login.spec.ts', originalSelector: '#login-btn', healedSelector: '[data-testid="login"]', healed: true },
      root
    );
    expect(patch.line).toBe(6);
    expect(patch.diff).toContain('+  get loginButton() { return this.healablePage.getByTestId(\'login\'); }');
  });

  it('matches RegExp shorthand locators', () => {
    const root = project({ 'pages/LoginPage.ts': LOGIN_PAGE });
    const found = findLocatorDeclaration('getByText(/help/i)', root);
    expect(found?.line).toBe(7);
  });

  it('replaces only the last call of a chained locator', () => {
    const root = project({ 'pages/LoginPage.ts': LOGIN_PAGE });
    const patch = buildSuggestedPatch(
      {
        testFile: 'tests/login.spec.ts',
        originalSelector: 'table >> getByRole("button", name="Delete")',
        healedSelector: '[data-testid="del"]',
        healed: true,
      },
      root
    );
    expect(patch.diff).toContain(
      "+  get deleteButtons() { return this.healablePage.locator('table').getByTestId('del'); }"
    );
  });

  it('prefers page objects over spec files and lists other locations', () => {
    const root = project({
      'tests/login.spec.ts': "await healablePage.locator('#login-btn').click();\n",
      'pages/LoginPage.ts': LOGIN_PAGE,
    });
    const patch = buildSuggestedPatch(
      { testFile: 'tests/login.spec.ts', originalSelector: '#login-btn', healedSelector: '#login-new', healed: true },
      root
    );
    expect(patch.file).toBe('pages/LoginPage.ts');
    expect(patch.otherLocations).toEqual([{ file: 'tests/login.spec.ts', line: 1 }]);
  });

  it('gives a textual suggestion when the declaration cannot be found', () => {
    const root = project({ 'pages/LoginPage.ts': LOGIN_PAGE });
    const patch = buildSuggestedPatch(
      { testFile: 'tests/login.spec.ts', originalSelector: '#not-here', healedSelector: '#somewhere', healed: true },
      root
    );
    expect(patch.located).toBe(false);
    expect(patch.file).toBeNull();
    expect(patch.diff).toContain('Could not locate the declaration of #not-here');
    expect(patch.diff).toContain("+ locator('#somewhere')");
    expect(patch.suggestion).toContain("locator('#somewhere')");
  });

  it('explains that failed heals have nothing to update', () => {
    const root = project({ 'pages/LoginPage.ts': LOGIN_PAGE });
    const patch = buildSuggestedPatch(
      { testFile: 'tests/login.spec.ts', originalSelector: '#login-btn', healedSelector: null, healed: false },
      root
    );
    expect(patch.newLocator).toBeNull();
    expect(patch.diff).toBe('');
    expect(patch.suggestion).toMatch(/No replacement was applied/);
  });

  it('ignores node_modules when searching', () => {
    const root = project({ 'node_modules/pkg/pages/LoginPage.ts': LOGIN_PAGE });
    expect(findLocatorDeclaration('#login-btn', root)).toBeNull();
  });
});
