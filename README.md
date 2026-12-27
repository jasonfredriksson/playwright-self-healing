# 🩹 PSH (`playwright-self-healing`)

[![CI](https://github.com/jasonfredriksson/playwright-self-healing/actions/workflows/ci.yml/badge.svg)](https://github.com/jasonfredriksson/playwright-self-healing/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/playwright-self-healing.svg)](https://www.npmjs.com/package/playwright-self-healing)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](https://opensource.org/licenses/MIT)

**PSH is a self-healing locator framework for [Playwright](https://playwright.dev/).** The npm package name is `playwright-self-healing`. It automatically recovers from broken selectors using intelligent DOM comparison — while ensuring real bugs are never masked.

When your UI changes and selectors break, PSH finds the correct element by comparing six dimensions of similarity against stored snapshots. It heals what it can, flags what it's unsure about, and fails on what it should.

## Requirements

- Node.js 20 or newer
- `@playwright/test` 1.40 or newer

---

## Why?

UI test suites are fragile. A developer renames a CSS class, changes an ID, or restructures a component — and suddenly 30 tests fail even though the application works perfectly. You spend hours updating selectors instead of finding real bugs.

Self-healing fixes this by making your locators resilient to cosmetic UI changes, while keeping your assertions strict so real regressions are always caught.

### Design Philosophy

| Principle | How it works |
|---|---|
| **Heal locators, not assertions** | Only element-finding is healed. `expect()` failures always surface as real bugs. |
| **Confidence-based decisions** | Every heal has a score. High confidence: auto-heal. Medium: flag for review. Low: fail normally. |
| **Full transparency** | Every healing event is logged with a detailed breakdown of what changed and why. |
| **No vendor lock-in** | Your tests are standard Playwright. Remove the wrapper and they still work. |

---

## Quick Start

### 1. Install

```bash
npm install playwright-self-healing
```

### 2. Initialize

```bash
npx self-healing-init
```

This creates the snapshot database and adds `.healing-data/` to your `.gitignore`.

### 3. Add the Reporter

In your `playwright.config.ts`:

```typescript
import { defineConfig } from 'playwright-self-healing/fixtures';

export default defineConfig({
  reporter: [
    ['html'],
    ['playwright-self-healing/reporter'],
  ],
  // Optional reporter output directory:
  // ['playwright-self-healing/reporter', { outputDir: '.healing-data/reports' }],
});
```

### 4. Write Tests

Replace `page` with `healablePage` for locator operations:

```typescript
import { test, expect } from 'playwright-self-healing/fixtures';

test('user can log in', async ({ healablePage }) => {
  await healablePage.goto('/login');

  // Self-healing locators — resilient to selector changes
  await healablePage.locator('#email').fill('user@example.com');
  await healablePage.locator('#password').fill('secret');
  await healablePage.locator('#submit-btn').click();

  // Assertions use expect() and are NEVER healed
  const greeting = healablePage.locator('.welcome-msg');
  await expect(await greeting.resolved()).toHaveText('Welcome!');
  await expect(healablePage.page).toHaveURL('/dashboard');
});
```

### 5. Run

```bash
npx playwright test
```

On the first run, the framework snapshots every element. On subsequent runs, if a selector breaks, healing kicks in automatically.

---

## How It Works

```
    locator('#submit-btn')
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

### Fixtures

```typescript
import { test, expect } from 'playwright-self-healing/fixtures';
```

#### `healablePage`

A wrapper around Playwright's `Page` with self-healing capabilities:

```typescript
// CSS selectors
healablePage.locator('#my-id')
healablePage.locator('.my-class')
healablePage.locator('button[type="submit"]')

// Playwright shorthand methods
healablePage.getByRole('button', { name: 'Submit' })
healablePage.getByTestId('login-btn')
healablePage.getByText('Click me')
healablePage.getByLabel('Email')
healablePage.getByPlaceholder('Enter email')
healablePage.getByAltText('Company logo')
healablePage.getByTitle('Close')
healablePage.locator('table').getByRole('button', { name: 'Delete' }).first()
```

#### `healableLocator.resolved()`

Returns the underlying Playwright `Locator` after healing resolution. Use for assertions:

```typescript
const btn = healablePage.locator('#btn');
await expect(await btn.resolved()).toHaveText('Submit');
await expect(await btn.resolved()).toBeVisible();
```

#### `healablePage.page`

Access the raw Playwright `Page` for non-healing operations:

```typescript
await expect(healablePage.page).toHaveURL('/dashboard');
await expect(healablePage.page).toHaveTitle('My App');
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

// Close the SQLite/JSON store when the standalone page is no longer needed.
healable.dispose();
```

### Direct API Access

For advanced use cases:

```typescript
import {
  HealingEngine,
  SnapshotStore,
  createConfig,
} from 'playwright-self-healing';

const config = createConfig({ verbose: true });
const store = new SnapshotStore(config.dbPath);
const engine = new HealingEngine(config, store);

const result = await engine.attemptHeal(page, '#old-selector', 'test.ts', 'my test');
console.log(result.healed, result.confidence, result.explanation);
```

---

## Safety Guardrails

### Assertions Are Never Healed

The framework draws a hard line: element-finding can be healed, assertions cannot. If `expect(element).toHaveText('Submit')` fails because the text is now 'Delete', that's a real bug.

### Heal Limits

If too many locators break in a single test (`maxHealsPerTest`: 3) or across a run (`maxHealsPerRun`: 15), the framework stops healing and fails normally. This prevents cascading fixes that might mask a larger problem.

### No-Heal Patterns

Selectors whose tokens match words like "assert", "expect", or "verify" are never healed. Matching is token-aware: `#checkout-btn` is eligible for healing, while `#check-btn` and `[data-testid="assert-ok"]` are not. Patterns written as `/regex/flags` are treated as regular expressions.

### The Review Tier

When confidence is between 50% and 75%, the replacement locator is applied, the event is flagged as "needs review", and the test continues. Your team is alerted to verify the healing was appropriate. Set `failOnReview: true` if CI should record the review-tier heal and fail before the action runs.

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

After a run, find the report at `.healing-data/reports/healing-report.html` with summary cards, event details, and score breakdowns.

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

Set `failOnReview: true` in `healingConfig` so a review-tier heal fails the test immediately. You can also inspect the JSON report:

```bash
REVIEWS=$(jq '.summary.reviewNeeded' .healing-data/reports/healing-report.json 2>/dev/null || echo "0")
if [ "$REVIEWS" -gt "0" ]; then
  echo "Healing events need manual review"
  exit 1
fi
```

Do not upload `.healing-data/` from environments that contain credentials or personal data. Snapshots redact common secrets by default, but the directory is still local test state.

---

## Extending

### Custom Similarity Weights

```typescript
healingConfig: {
  similarityWeights: {
    textContent: 0.40,    // Increase for content-heavy apps
    attributes: 0.20,
    structure: 0.20,
    tagName: 0.05,
    visualPosition: 0.10,
    ariaRole: 0.05,
  },
}
```

### LLM Integration

The `HealingResult` object contains full context (snapshots, candidates, scores, DOM diffs) that can be passed to an LLM for advanced triage decisions.

---

## Comparison with Other Tools

| Feature | playwright-self-healing | Healenium | Testim | mabl |
|---|---|---|---|---|
| **Open source** | MIT | Apache 2.0 | Proprietary | Proprietary |
| **Playwright support** | Native | Selenium only | Yes | Yes |
| **Transparent scoring** | Full breakdown | Partial | Black box | Black box |
| **Configurable thresholds** | All tunable | Limited | No | No |
| **Review tier** | 3-tier system | Binary | No | No |
| **Infrastructure** | None (SQLite) | PostgreSQL + backend | Cloud | Cloud |
| **Vendor lock-in** | None | Low | High | High |

---

## FAQ

**Q: What happens on the first run?**
The framework snapshots every element but can't heal anything yet. Tests run normally.

**Q: Can this mask real bugs?**
It's designed not to. Assertions are never healed. Confidence thresholds, the review tier, and heal limits add multiple layers of protection.

**Q: Does it slow down my tests?**
Negligibly on the passing path. Snapshot capture adds a few milliseconds per element. By default, healing starts after `probeTimeout` plus `healGraceTimeout` (about 3 seconds) so slow-loading elements still have a chance to appear. Set `fastHeal: true` if you prefer healing immediately after the probe.

**Q: What about dynamic content?**
Multi-dimensional scoring handles this. Even if an ID changes, text, structure, and position still identify the element.

**Q: Can I migrate incrementally?**
Yes. Change the import in individual test files. Tests using the regular `page` fixture continue working unchanged.

**Q: Where are snapshots stored?**
By default PSH writes `.healing-data/snapshots.db`. If SQLite cannot be loaded, it falls back to a JSON file beside that path. Existing SQLite databases keep working when `better-sqlite3` or Node's `node:sqlite` is available.

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for development setup and guidelines.

## License

[MIT](LICENSE)
