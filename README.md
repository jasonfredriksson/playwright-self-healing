# 🩹 PSH (`playwright-self-healing`)

[![CI](https://github.com/jasonfredriksson/playwright-self-healing/actions/workflows/ci.yml/badge.svg)](https://github.com/jasonfredriksson/playwright-self-healing/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/playwright-self-healing.svg)](https://www.npmjs.com/package/playwright-self-healing)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

**PSH is a self-healing locator framework for [Playwright](https://playwright.dev/).** It recovers from broken selectors using DOM similarity scoring — while ensuring real bugs are never masked.

When your UI changes and selectors break, PSH finds the correct element by comparing six dimensions of similarity against stored snapshots. It heals what it can, flags what it's unsure about, and fails on what it should.

## Requirements

- Node.js 20 or newer
- `@playwright/test` 1.40 or newer

---

## Design Philosophy

| Principle | How it works |
|---|---|
| **Heal locators, not assertions** | Only element-finding is healed. `expect()` failures always surface as real bugs. |
| **Confidence-based decisions** | Every heal has a score. High: auto-heal. Medium: flag for review. Low: fail. |
| **Full transparency** | Every healing event is logged with a detailed breakdown of what changed and why. |
| **Page Object Model, not inline selectors** | Locators live inside page objects. Tests read as user actions, never as CSS. |

---

## Quick Start

### 1. Install

```bash
npm install playwright-self-healing
```

That's it — there's no required init step. PSH creates `.healing-data/` on first run. Add it to your `.gitignore`.

### 2. Define a page object

Locators live inside the page object. Tests never see selectors.

```typescript
// pages/LoginPage.ts
import { expect } from '@playwright/test';
import { BasePage } from 'playwright-self-healing';

export class LoginPage extends BasePage {
  // Interactive — self-healing locators used by action methods
  get emailInput()    { return this.healablePage.getByLabel('Email'); }
  get passwordInput() { return this.healablePage.getByLabel('Password'); }
  get submitButton()  { return this.healablePage.getByRole('button', { name: 'Sign in' }); }

  // Read-only — plain Playwright locators for assertions (never healed)
  get welcomeBanner() { return this.page.getByRole('status'); }
  get emailError()    { return this.page.getByText('Email is required'); }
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

  // Assertions live in the page object too, and are never healed
  async expectWelcome() {
    await expect(this.welcomeBanner).toContainText('Welcome back');
  }

  async expectValidationErrors() {
    await expect(this.emailError).toBeVisible();
    await expect(this.passwordError).toBeVisible();
  }
}
```

### 3. Register page objects as fixtures

```typescript
// tests/fixtures.ts
import { definePageObjects, expect } from 'playwright-self-healing/fixtures';
import { LoginPage } from '../pages/LoginPage';

export const test = definePageObjects({
  loginPage: (healablePage) => new LoginPage(healablePage),
});

export { expect };
```

Need custom non-page-object fixtures too? Call `.extend()` on the returned `test`:

```typescript
export const test = definePageObjects({
  loginPage: (healablePage) => new LoginPage(healablePage),
}).extend<{ testData: TestData }>({
  testData: async ({}, use) => use(await loadTestData()),
});
```

### 4. Write tests as user actions

```typescript
// tests/login.spec.ts
import { test } from './fixtures';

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
```

### 5. Run

```bash
npx playwright test
```

On the first run, the framework snapshots every element. On subsequent runs, if a selector breaks, healing kicks in automatically.

### Optional: reporter

The reporter is optional. Heals are always recorded as Playwright test annotations. Add the reporter for an HTML dashboard:

```typescript
// playwright.config.ts
import { defineConfig } from 'playwright-self-healing/fixtures';

export default defineConfig({
  reporter: [
    ['html'],
    ['playwright-self-healing/reporter'],
  ],
});
```

### Optional: init command

`npx self-healing-init` pre-creates `.healing-data/` and appends it to `.gitignore`. Nothing needs it to be run before writing tests.

---

## How It Works

```
    loginPage.loginButton.click()
            |
            v
    +----------------+
    | Probe original |--- Found --->  Snapshot for future healing
    | then grace     |                          Done
    | wait           |
    +-------+--------+
            |
     Still missing
            |
            v
    +----------------+
    | Load stored    |--- No snapshot --->  Fail normally
    | snapshot       |    (must pass once)
    +-------+--------+
            |
            v
    +----------------+
    | Scan current   |
    | page DOM for   |
    | candidates     |
    +-------+--------+
            |
            v
    +----------------+
    | Score each     |    >= 75%  ->  Auto-heal + log
    | candidate by   |---
    | similarity     |    50-74% ->  Apply, flag for review, continue
    |                |---
    +----------------+    < 50% or ambiguous ->  Fail normally
```

### Similarity Scoring

Each candidate element is scored across six dimensions:

| Dimension | Default Weight | What it compares |
|---|---|---|
| **Text Content** | 30% | Visible text (Levenshtein distance) |
| **Attributes** | 25% | id, data-testid, name, type, etc. (weighted Jaccard) |
| **DOM Structure** | 15% | Parent chain, sibling context, child index |
| **Tag Name** | 10% | Element type, with partial credit for similar tags |
| **Visual Position** | 10% | Bounding box proximity and size |
| **ARIA** | 10% | Role and label attributes |

All weights are configurable per your application's characteristics.

---

## Configuration

Pass configuration through `playwright.config.ts`:

```typescript
import { defineConfig } from 'playwright-self-healing/fixtures';
import { defineHealingConfig } from 'playwright-self-healing';

export default defineConfig({
  use: {
    healingConfig: defineHealingConfig({
      confidenceThreshold: 0.80,
      maxHealsPerTest: 2,
      verbose: true,
    }),
  },
});
```

### Options

| Option | Type | Default | Description |
|---|---|---|---|
| `enabled` | `boolean` | `true` | Enable/disable healing globally |
| `confidenceThreshold` | `number` | `0.75` | Minimum score to auto-heal |
| `reviewFloorThreshold` | `number` | `0.50` | Below this, healing is rejected entirely |
| `maxHealsPerTest` | `number` | `3` | Max heals per individual test |
| `maxHealsPerRun` | `number` | `15` | Max heals across the entire run |
| `dbPath` | `string` | `.healing-data/snapshots.db` | SQLite database location |
| `verbose` | `boolean` | `false` | Print detailed healing info to console |
| `domContextDepth` | `number` | `3` | Levels of parent/sibling context to capture |
| `noHealPatterns` | `string[]` | `['assert','expect',...]` | Whole-token selector patterns that are never healed |
| `timeout` | `number` | `30000` | Max wait (ms) for a locator; action `timeout` options override this |
| `probeTimeout` | `number` | `1000` | Fast initial lookup (ms) before a locator is treated as missing |
| `healGraceTimeout` | `number` | `2000` | Extra wait (ms) for a slow original locator before healing starts |
| `failOnReview` | `boolean` | `false` | If `true`, review-tier heals are recorded and the test fails before the action runs |
| `fastHeal` | `boolean` | `false` | If `true`, healing may start immediately after `probeTimeout` |
| `healAbsenceQueries` | `boolean` | `false` | If `true`, `count()` / `isVisible()` / `isHidden()` may heal a missing locator |
| `minAmbiguityMargin` | `number` | `0.05` | Reject a heal when the top two candidates are closer than this margin |
| `maxCandidates` | `number` | `200` | Maximum candidates scored after visibility and relevance prefiltering |
| `storage` | `'auto' \| 'sqlite' \| 'json'` | `'auto'` | Prefer SQLite and fall back to JSON if SQLite cannot be loaded |
| `redactSensitiveData` | `boolean` | `true` | Redact password values, tokens, and auth query strings in snapshots |
| `healingLogLimit` | `number` | `5000` | Maximum healing log rows retained in storage |
| `similarityWeights` | `object` | *(see above)* | Weight for each scoring dimension |

`captureScreenshots` is deprecated and ignored. Existing configs that still set it continue to load.

---

## API Reference

### `BasePage`

```typescript
import { BasePage } from 'playwright-self-healing';

class MyPage extends BasePage {
  // this.healablePage: HealablePage (self-healing)
  // this.page:         Page         (raw Playwright)
}
```

### `definePageObjects(factories)`

```typescript
import { definePageObjects, expect } from 'playwright-self-healing/fixtures';

export const test = definePageObjects({
  loginPage: (healablePage) => new LoginPage(healablePage),
});
```

Each key becomes a typed fixture; tests destructure them directly.

### Locator methods (for use inside page objects)

`HealablePage` wraps Playwright's `Page` with self-healing locator factories. Declare these locators as getters inside your page objects, and let tests call the page object's action methods:

```typescript
export class LoginPage extends BasePage {
  // Accessible locators (preferred)
  get emailInput()  { return this.healablePage.getByLabel('Email'); }
  get submitButton() { return this.healablePage.getByRole('button', { name: 'Sign in' }); }
  get helpLink()    { return this.healablePage.getByText('Help'); }
  get rememberMe()  { return this.healablePage.getByRole('checkbox', { name: 'Remember me' }); }

  // Other factories: getByTestId(), getByPlaceholder(), getByAltText(), getByTitle(),
  // and locator() for CSS when no accessible locator fits.
  get deleteButtons() {
    return this.healablePage.locator('table').getByRole('button', { name: 'Delete' });
  }
  get firstDeleteButton() { return this.deleteButtons.first(); }
}
```

### Assertions through page objects

Put assertions in page-object methods, and call those methods from tests:

```typescript
// pages/LoginPage.ts
export class LoginPage extends BasePage {
  // Plain Playwright locator for assertions: never healed, so real bugs still fail
  get welcomeBanner() { return this.page.getByRole('status'); }

  async expectWelcome() {
    await expect(this.welcomeBanner).toContainText('Welcome back');
  }
}

// tests/login.spec.ts
test('signs in successfully', async ({ loginPage }) => {
  await loginPage.navigate();
  await loginPage.login('user@company.com', 'MyPassword123');
  await loginPage.expectWelcome();
});
```

Assertion locators inside page objects are plain Playwright locators, preferably accessible ones such as `this.page.getByRole()` or `this.page.getByText()`. Assertions are never healed.

`asLocator()` and the legacy `resolved()` remain available for existing code, but new tests should use page-object assertion methods instead.

### Page-level assertions

Put URL and title assertions in page-object methods too, using the raw Playwright `Page` exposed as `this.page`:

```typescript
export class DashboardPage extends BasePage {
  async expectOnDashboard() {
    await expect(this.page).toHaveURL(/dashboard/);
  }
}
```

### Standalone Usage (without fixtures)

For custom test setups or integration with other frameworks:

```typescript
import { createHealablePage } from 'playwright-self-healing/fixtures';

const healable = createHealablePage(page, {
  testFile: __filename,
  testName: 'my test',
  config: { verbose: true, confidenceThreshold: 0.80 },
});

healable.dispose(); // close the SQLite/JSON store
```

### Direct API Access

For advanced use cases:

```typescript
import { HealingEngine, SnapshotStore, createConfig } from 'playwright-self-healing';

const config = createConfig({ verbose: true });
const store = new SnapshotStore(config.dbPath);
const engine = new HealingEngine(config, store);

const result = await engine.attemptHeal(page, '#old-selector', 'test.ts', 'my test');
```

---

## Safety Guardrails

### Assertions Are Never Healed

Element-finding can be healed. Assertions cannot. If `expect(loginPage.welcomeBanner).toHaveText('Welcome')` fails because the text is now 'Delete', that's a real bug.

### Heal Limits

If too many locators break in a single test (`maxHealsPerTest`: 3) or across a run (`maxHealsPerRun`: 15), the framework stops healing and fails normally. This prevents cascading fixes that might mask a larger problem.

### No-Heal Patterns

Selectors whose tokens match words like "assert", "expect", or "verify" are never healed. Matching is token-aware: `#checkout-btn` is eligible for healing, while `#check-btn` and `[data-testid="assert-ok"]` are not. Patterns written as `/regex/flags` are treated as regular expressions.

### The Review Tier

When confidence is between 50% and 75%, the replacement locator is applied, the event is flagged as "needs review", and the test continues. Set `failOnReview: true` if CI should record the review-tier heal and fail before the action runs.

### Absence Queries

`count()`, `isVisible()`, and `isHidden()` follow Playwright semantics and do **not** heal by default. If `#deleted-row` is gone, `count()` returns `0` even when a similar row is still on the page. Set `healAbsenceQueries: true` only if a query should search for a replacement.

---

## Reporting

### Console Output

```
✅ [HEALED] Login > should log in
   "#login-btn" → "#submit-button" (87.3% confidence)

⚠️ [NEEDS REVIEW] Navigation > sidebar links
   ".nav-settings" → "a:nth-of-type(3)" (62.1% confidence)
```

### HTML Dashboard

After a run with the reporter enabled, find the report at `.healing-data/reports/healing-report.html` with summary cards, event details, and score breakdowns.

### JSON Report

Machine-readable report at `.healing-data/reports/healing-report.json` for CI integration.

---

## CI Integration

### GitHub Actions

```yaml
- name: Run tests
  run: npx playwright test

- name: Upload healing report
  if: always()
  uses: actions/upload-artifact@v4
  with:
    name: healing-report
    path: .healing-data/reports/
```

### Failing CI on Review-Needed Heals

Set `failOnReview: true` in `healingConfig`, or inspect the JSON report:

```bash
REVIEWS=$(jq '.summary.reviewNeeded' .healing-data/reports/healing-report.json 2>/dev/null || echo "0")
if [ "$REVIEWS" -gt "0" ]; then
  echo "Healing events need manual review"
  exit 1
fi
```

Do not commit `.healing-data/` and avoid uploading it from environments that contain credentials.

---

## Migrating From 1.1

Pre-1.2 examples put locators directly in tests (`healablePage.locator('#email').fill(...)` inside a `test(...)` body). That still works — nothing breaks. New code should:

1. Move those locators into a `BasePage` subclass as getters.
2. Register the page object with `definePageObjects(...)` in a shared fixtures module.
3. In tests, call action methods (`loginPage.login(...)`) and never reference selectors.

This keeps selectors in one place and makes tests read as business behavior.

---

## FAQ

**Q: Do I need to run `self-healing-init`?**
No. The snapshot store and reporter directories are created on first use. The command is a convenience for pre-creating the directory and appending `.healing-data/` to `.gitignore`.

**Q: What happens on the first run?**
The framework snapshots every element but can't heal anything yet. Tests run normally.

**Q: Does it slow down my tests?**
Negligibly on the passing path. By default, healing waits `probeTimeout` plus `healGraceTimeout` (about 3 seconds) so slow-loading elements still have a chance to appear. Set `fastHeal: true` for immediate-probe healing.

**Q: Can I migrate incrementally?**
Yes. Existing `healablePage` usage keeps working. Move selectors into page objects as you touch each file.

**Q: Where are snapshots stored?**
PSH writes `.healing-data/snapshots.db` by default. If SQLite cannot be loaded, it falls back to a JSON file beside that path.

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup.

## License

[MIT](LICENSE)
