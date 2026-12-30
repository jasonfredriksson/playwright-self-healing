# 🩹 PSH (`playwright-self-healing`)

[![CI](https://github.com/jasonfredriksson/playwright-self-healing/actions/workflows/ci.yml/badge.svg)](https://github.com/jasonfredriksson/playwright-self-healing/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/playwright-self-healing.svg)](https://www.npmjs.com/package/playwright-self-healing)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)
[![Python port: PPSH](https://img.shields.io/badge/Python%20port-PPSH-emerald.svg)](https://github.com/jasonfredriksson/ppsh)

**PSH is a self-healing locator framework for [Playwright](https://playwright.dev/).** It recovers from broken selectors using DOM similarity scoring — while ensuring real bugs are never masked.

When your UI changes and selectors break, PSH finds the correct element by comparing six dimensions of similarity against stored snapshots. It heals what it can, flags what it's unsure about, and fails on what it should.

> **Runs on any laptop, no GPU, model, or subscription needed.** Healing is fully automatic and deterministic: PSH scores candidate elements with fixed similarity rules that run locally in your Playwright process. That makes it practical for QA testers who don't have a powerful machine to run models or a paid AI plan. It works offline and in CI, every heal is explainable from the score breakdown in the report, and it sits happily alongside AI tools if you use them.


> **Using Python?** Check out **[PPSH (pytest-playwright-self-healing)](https://github.com/jasonfredriksson/ppsh)** — the official Python port of PSH with a pytest-playwright plugin, sync and async APIs, and the same 6-dimension deterministic scoring.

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
| **Runs locally, on modest hardware** | Healing is deterministic similarity scoring in your own process. No GPU, model, API key, or subscription needed, and it works alongside AI tools if you use them. |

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

`npx self-healing-approve` records the heals from the last report in the approved-heals file used by `maxUnreviewedHeals`. See [Strict CI: Review Every Heal](#strict-ci-review-every-heal).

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
| `maxUnreviewedHeals` | `number` | `undefined` (off) | Strict CI: fail the run when more applied heals, auto-heals included, are missing from the approved-heals file than this limit. `0` requires every heal to be approved. Needs the reporter |
| `approvedHealsPath` | `string` | `.healing-data/approved-heals.json` | Approved-heals file used by `maxUnreviewedHeals` |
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

After a run with the reporter enabled, find the report at `.healing-data/reports/healing-report.html` with summary cards, event details, score breakdowns, and a suggested page-object patch for every heal.

### JSON Report

Machine-readable report at `.healing-data/reports/healing-report.json` for CI integration. Each event includes a `suggestedPatch`, and the report includes a `strictReview` section.

### Suggested Page-Object Patches

Every event in `.healing-data/reports/healing-report.json` has a `suggestedPatch`:

```json
"suggestedPatch": {
  "oldLocator": "getByRole(\"button\", name=\"Sign in\")",
  "newLocator": "#submit-new",
  "file": "pages/LoginPage.ts",
  "line": 6,
  "located": true,
  "diff": "--- a/pages/LoginPage.ts\n+++ b/pages/LoginPage.ts\n@@ -5,3 +5,3 @@\n ...\n-  get submitButton() { return this.healablePage.getByRole('button', { name: 'Sign in' }); }\n+  get submitButton() { return this.healablePage.locator('#submit-new'); }\n ...",
  "suggestion": "In pages/LoginPage.ts line 6, replace getByRole('button', { name: 'Sign in' }) with locator('#submit-new')."
}
```

- `oldLocator` and `newLocator` are the locator that broke and the replacement PSH used.
- When PSH finds where the old locator is declared, `file` and `line` point to it and `diff` is a unified diff that replaces only that locator call. Page objects are preferred over spec files, and other matches are listed in `otherLocations`.
- When the declaration cannot be found, `located` is `false` and `diff` is a short textual suggestion showing the old locator and the replacement expression.
- For failed heals, `newLocator` is `null` and the suggestion says that no replacement was applied.

The HTML report shows the same information in a **Suggested Page-Object Patch** column. Patches are suggestions: review them before applying. Pass `{ suggestPatches: false }` to the reporter to leave them out, or `{ sourceRoot: 'src' }` to search a different directory for declarations (default: the directory of the Playwright config).


---

## Strict CI: Review Every Heal

By default PSH lets auto-heals (confidence at or above `confidenceThreshold`) pass silently. For strict CI, set `maxUnreviewedHeals` so a run fails until a human has reviewed and approved each heal, including auto-heals.

```typescript
// playwright.config.ts
import { defineConfig } from 'playwright-self-healing/fixtures';
import { defineHealingConfig } from 'playwright-self-healing';

export default defineConfig({
  reporter: [
    ['html'],
    ['playwright-self-healing/reporter'],
  ],
  use: {
    healingConfig: defineHealingConfig({
      maxUnreviewedHeals: 0, // fail on any heal that is not approved
      // approvedHealsPath: '.healing-data/approved-heals.json', // default
    }),
  },
});
```

How it works:

1. At the end of the run, the PSH reporter counts every applied heal (auto-heals and review-tier heals) that is not listed in the approved-heals file. The same heal repeated by a retry counts once. Failed heal attempts are not counted.
2. If the count is greater than `maxUnreviewedHeals`, the reporter prints the unreviewed heals and marks the run as failed. A count equal to the limit passes, so `0` means every heal must be approved.
3. The JSON and HTML reports include a `strictReview` section with the limit, the count, and the unreviewed heals.

The check needs the reporter, because only the reporter sees the whole run. You can also set `maxUnreviewedHeals` and `approvedHealsPath` as reporter options (`['playwright-self-healing/reporter', { maxUnreviewedHeals: 0 }]`); reporter options override `healingConfig`. If the approved-heals file exists but is not valid, the run fails with an explanation. Leaving `maxUnreviewedHeals` unset keeps the 1.2 behaviour.

### Approved-heals file

Default path: `.healing-data/approved-heals.json`, relative to the working directory. Change it with `approvedHealsPath`.

```json
{
  "version": 1,
  "approved": [
    {
      "testFile": "tests/login.spec.ts",
      "testName": "signs in successfully",
      "originalSelector": "getByRole(\"button\", name=\"Sign in\")",
      "healedSelector": "#submit-new",
      "approvedAt": "2026-12-29T10:00:00.000Z"
    }
  ]
}
```

A heal is approved when `testFile`, `testName`, `originalSelector`, and `healedSelector` all match. `approvedAt` is optional. A bare JSON array of the same entries is also accepted. A missing file means nothing is approved yet.

Commit this file so CI sees the approvals. Because `.healing-data/` is usually ignored, un-ignore the file:

```gitignore
.healing-data/*
!.healing-data/approved-heals.json
```

### Approving heals

Review the suggested patches in the report, update the page objects (or accept the heal), then record the heals from the last report as approved:

```bash
npx self-healing-approve --dry-run   # show what would be approved
npx self-healing-approve             # write .healing-data/approved-heals.json
npx self-healing-approve --list      # show the approved heals
```

| Option | Description |
|---|---|
| `--report <path>` | Report to read. Default `.healing-data/reports/healing-report.json`; if that file does not exist, the newest `<folder>/.healing-data/reports/healing-report.json` one level down is used, because the reporter writes under the test directory when `testDir` is set |
| `--approved <path>` | Approved-heals file to update (default `.healing-data/approved-heals.json`) |
| `--dry-run` | Print the heals that would be approved without writing |
| `--list` | Print the currently approved heals |

Existing approvals are kept, and approving twice does not create duplicates. The same logic is available as `approveHealsFromReport()` from `playwright-self-healing`.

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

### Failing CI on Unreviewed Heals

Set `maxUnreviewedHeals: 0` to fail CI on any heal, including auto-heals, that is not in the approved-heals file. See [Strict CI: Review Every Heal](#strict-ci-review-every-heal).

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

**Q: Does PSH use AI?**
PSH doesn't need one. Healing is fully automatic and deterministic: it compares each candidate element with the stored snapshot across six dimensions (text, attributes, DOM structure, tag name, visual position, and ARIA), combines them with fixed weights, and uses the resulting score to decide whether to heal, flag for review, or fail. All of this runs locally in your Playwright process, with no model to download or call and no network connection, so it works for testers without a powerful computer or a paid AI plan, offline and in CI. Every heal is explainable: the report shows the confidence score and how each dimension contributed. If you use AI tools in your workflow, PSH sits happily alongside them.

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
