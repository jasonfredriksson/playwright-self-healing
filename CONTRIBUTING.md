# Contributing to playwright-self-healing

Thanks for your interest in contributing! This document covers the development workflow and guidelines.

## Development Setup

1. **Clone the repo:**
   ```bash
   git clone https://github.com/jasonfredriksson/playwright-self-healing.git
   cd playwright-self-healing
   ```

2. **Install dependencies:**
   ```bash
   npm install
   npx playwright install chromium firefox webkit
   ```

3. **Build:**
   ```bash
   npm run build
   ```

4. **Run tests:**
   ```bash
   npm test
   npm run check:package
   ```

`npm test` runs the Vitest unit and integration tests, then the Playwright end-to-end tests. The strict-review integration test (`tests/integration/strict-review.test.ts`) builds the package and runs a real Playwright suite in a temporary project, copied rather than linked, to check `maxUnreviewedHeals`, `npx self-healing-approve`, and suggested patches.

Tests live in `tests/unit/` (pure logic and reporter output), `tests/integration/` (healing in a real browser), and `tests/e2e/` (Page Object Model browser tests).

## Project Structure

```
src/
├── index.ts              # Package entry point and exports
├── base-page.ts          # BasePage POM base class
├── config.ts             # Configuration types and defaults
├── types.ts              # Shared type definitions
├── fixtures.ts           # Playwright test fixtures + definePageObjects()
├── healable-page.ts      # Page and frame proxy wrappers
├── healable-locator.ts   # Healing locator wrapper
├── healing-engine.ts     # Core healing orchestration
├── similarity.ts         # Element comparison and scoring
├── snapshot-store.ts     # SQLite/JSON persistence layer
├── selector-utils.ts     # Native Playwright locator descriptors
├── no-heal.ts            # Token-aware no-heal pattern matching
├── reporter.ts           # Custom Playwright reporter, suggested patches, strict review
├── approved-heals.ts     # Approved-heals file and maxUnreviewedHeals evaluation
└── patch-suggestions.ts  # Suggested page-object patches for healed locators
tests/
├── unit/                 # Vitest unit tests
├── integration/          # Playwright healing integration tests
└── e2e/                  # Page Object Model browser tests
scripts/
├── check-package.js      # CJS/ESM + pnpm-isolation packaging check
└── check-examples.js     # Verifies examples compile and have no inline locators
```

## Making Changes

### Adding a New Similarity Dimension

1. Add the weight to `SimilarityWeights` in `config.ts`
2. Add the default weight to `DEFAULT_CONFIG`
3. Implement the comparison function in `similarity.ts`
4. Include it in `computeSimilarity()` with the new weight
5. Add the field to `ScoreBreakdown` in `types.ts`
6. Update the reporter to display it

### Adding a New Locator Strategy

1. Add the method to `HealablePage` in `healable-page.ts`
2. Ensure it returns a `HealableLocator`
3. The healing engine works generically — no changes needed there

### Modifying the Scoring Algorithm

All scoring logic lives in `similarity.ts`. Each comparison function returns a value between 0 and 1. Keep functions pure and well-tested.

## Code Guidelines

- **TypeScript strict mode** — all code must pass `tsc --strict`
- **Keep runtime dependencies minimal** — SQLite is preferred, with a JSON fallback when native SQLite cannot load
- **Every healing decision must be explainable** — if you add scoring logic, add corresponding explanation text in `healing-engine.ts`
- **Never heal assertions** — this is a core safety invariant. No code path should modify `expect()` behavior.
- **Test your changes** — add unit tests for new scoring logic, integration tests for new locator strategies

## Pull Request Process

1. Fork the repo and create a feature branch from `main`
2. Make your changes with clear, descriptive commit messages
3. Add/update tests as needed
4. Run `npm run lint && npm test` and ensure everything passes
5. Update the README if your change affects the public API
6. Open a PR with a description of what changed and why

## Reporting Bugs

Please open an issue with:
- Your Node.js and Playwright versions
- A minimal reproduction (test code + HTML that triggers the bug)
- Expected vs. actual behavior
- Healing report output if applicable

## Feature Requests

Open an issue tagged `enhancement` describing:
- The problem you're trying to solve
- Your proposed solution
- Any alternatives you've considered

## Code of Conduct

Be kind, be constructive, be collaborative. We're all here to make testing less painful.
