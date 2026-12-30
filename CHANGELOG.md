# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed
- Moved assertions out of the e2e login page object and the basic-usage example page objects. Specs now assert on the exposed read-only locators. The published BasePage and HealablePage APIs are unchanged.
- README, FAQ, and package metadata now state that PSH healing is fully automatic and deterministic: fixed similarity scoring that runs locally, with no AI, API keys, network calls, or subscription. No code or version change.
- Reframed that positioning around accessibility: PSH runs on any laptop, with no GPU, model, or subscription needed, so it works for testers without a powerful machine or a paid AI plan, and it sits alongside AI tools if you use them.

## [1.3.0] - 2026-12-29

This minor release adds strict CI review of heals and suggested page-object patches. Existing behaviour is unchanged unless `maxUnreviewedHeals` is set.

### Added
- `maxUnreviewedHeals` config option for strict CI. The PSH reporter counts every applied heal, including auto-heals above `confidenceThreshold`, that is not listed in the approved-heals file, and fails the run when the count exceeds the limit. Default `undefined` (off). `0` requires every heal to be approved
- `approvedHealsPath` config option for the approved-heals file. Default `.healing-data/approved-heals.json`
- `npx self-healing-approve` CLI that approves the applied heals from the last healing report, with `--report`, `--approved`, `--dry-run`, and `--list`
- `approveHealsFromReport()`, `readApprovedHeals()`, `writeApprovedHeals()`, `findUnreviewedHeals()`, `isHealApproved()`, `healApprovalKey()`, and `evaluateStrictReview()` exports, plus `DEFAULT_APPROVED_HEALS_PATH` and `DEFAULT_REPORT_PATH`
- Suggested page-object patch for every heal in `healing-report.json` (`suggestedPatch`: old locator, new locator, file, line, unified diff, and a textual suggestion) and in a new **Suggested Page-Object Patch** column in `healing-report.html`
- `buildSuggestedPatch()`, `findLocatorDeclaration()`, and `healedSelectorToExpression()` exports
- Reporter options `maxUnreviewedHeals`, `approvedHealsPath`, `sourceRoot`, and `suggestPatches`
- `strictReview` section in the JSON and HTML reports
- Unit and integration tests for strict review, heal approval, the approve CLI, and suggested patches

### Changed
- `package.json` registers the `self-healing-approve` binary
- Documentation describes PSH strict review, the approved-heals file format, and suggested patches

## [1.2.0] - 2026-12-27

This release prepares the first npm publish after `1.0.0`. GitHub already contained the unpublished `1.1.0` trust fixes; `1.2.0` adds the review fixes on top of that work, plus a Page Object Model-first authoring surface. The version is a minor bump because public APIs stay compatible, while several healing defaults are stricter so real bugs are less likely to be masked.

### Added (POM ergonomics)
- `BasePage` — reusable page object base class that wraps `HealablePage` and exposes `this.page` for assertions
- `definePageObjects(factories)` — typed Playwright fixture helper that registers page object classes so tests destructure `{ loginPage, customerPage }` directly
- `HealableLocator.asLocator()` — returns the current underlying Playwright `Locator` synchronously, kept for backward compatibility with existing assertions that used `await x.resolved()`; new tests should assert through page-object methods instead
- `npx self-healing-init` is now optional — the snapshot store and reporter create `.healing-data/` on first run; the command remains as a convenience for pre-creating the directory and updating `.gitignore`
- `scripts/check-examples.js` + `npm run check:examples` — fails if documented test examples declare locators inline or use `healablePage` directly, typechecks `examples/basic-usage` against the built `dist/`, and runs the example in Chromium against a bundled sample app

### Fixed
- `getByLabel()`, `getByPlaceholder()`, `getByRole()`, `getByText()`, and `getByTestId()` now call Playwright's native locator APIs instead of synthetic selector strings such as `label=Email`
- Healed CSS selectors escape IDs, class names, and attribute values, and are accepted only when they uniquely match one element
- Empty text and empty attribute maps no longer award a free perfect score, and an element's own class list is compared
- Ambiguous heals, where the top two candidates are closer than `minAmbiguityMargin`, are rejected
- `count()`, `isVisible()`, and `isHidden()` no longer heal by default, so absence checks cannot latch onto a similar remaining element
- Locator resolution waits `probeTimeout` plus `healGraceTimeout` before healing, so a slow-loading original element is not replaced by a lookalike and a broken selector does not wait the full action timeout
- Strict-mode violations are rethrown instead of being treated as missing elements
- Snapshot keys use portable paths relative to the working directory, with fallback lookup for older absolute-path keys and 1.0.0/1.1.0 shorthand selector strings
- Healing a locator updates the original snapshot instead of writing an orphan row for the generated selector
- Visual scoring uses the recorded viewport and document-relative coordinates
- Candidate scanning skips hidden nodes, ranks relevant matches before the cap, and walks open shadow roots
- Worker fixtures close SQLite connections, honor per-project `healingConfig`, and enforce `maxHealsPerRun` across workers
- `createHealablePage()` exposes `dispose()` so standalone callers can close the store
- Reporter retries no longer inflate the test count, empty runs rewrite stale reports, and HTML output includes the healing explanation
- Sensitive snapshot values such as password fields, tokens, and auth query strings are redacted by default
- ESM build resolves `better-sqlite3` relative to the installed package instead of `process.cwd()`, so pnpm-isolated installs and tests run from a different working directory no longer silently fall back to `node:sqlite` or JSON storage
- `SnapshotStore.sqliteDriver` is marked `@internal` and stripped from the public `.d.ts`; the field still exists at runtime so the packaging check keeps verifying the pnpm-isolation fix, but it is no longer part of the typed API surface

### Added
- Locator chaining: `first()`, `last()`, `nth()`, `filter()`, nested `locator()` / `getBy*()`
- `getByAltText()`, `getByTitle()`, `frameLocator()`, `clear()`, `pressSequentially()`, `waitFor()`, `setInputFiles()`, and `all()`
- Config options: `fastHeal`, `healGraceTimeout`, `healAbsenceQueries`, `minAmbiguityMargin`, `maxCandidates`, `storage`, `redactSensitiveData`, `healingLogLimit`
- `defineConfig()` and `defineHealingConfig()` helpers for typed Playwright configs
- Dual CommonJS and ESM package builds
- JSON snapshot storage fallback when SQLite cannot be loaded
- Playwright Page Object Model browser tests, plus Firefox and WebKit smoke coverage

### Changed
- Default healing waits `probeTimeout` plus `healGraceTimeout` before searching for a replacement. Set `fastHeal: true` to restore the 1.1.0 probe-then-heal timing
- Exported `buildRoleSelector()`, `buildTextSelector()`, `buildLabelSelector()`, and `buildPlaceholderSelector()` now return canonical snapshot keys such as `getByRole("button", name="Sign in")` instead of Playwright selector strings. Runtime queries use native `getBy*` APIs; the builders remain for compatibility.
- `captureScreenshots` is deprecated and ignored. Existing configs continue to load
- `better-sqlite3` is an optional dependency. Existing `.healing-data/snapshots.db` files are still used when SQLite is available
- Documentation introduces the library as PSH while keeping the npm package name `playwright-self-healing`

### Migration
- Existing tests that use `healablePage.locator(...)` inline continue to work. To adopt the POM pattern: extend `BasePage` for each screen, register page objects with `definePageObjects(...)`, and move `await (await x.resolved())` assertions into page-object assertion methods such as `loginPage.expectWelcome()`, backed by plain Playwright locators
- Re-run tests once after upgrading so snapshots are rewritten with portable keys, redacted attributes, and viewport metadata. Older snapshots are still read when possible
- If CI depended on `count()` or `isVisible()` healing a missing element, pass `healAbsenceQueries: true`
- If a suite depended on healing immediately after the 1 second probe, pass `fastHeal: true`
- If a custom `dbPath` is used, pass the same path to the reporter as `{ dbPath: '...' }` so run-wide heal counts reset between runs
- Call `healable.dispose()` after `createHealablePage()` in standalone scripts
- Do not commit `.healing-data/` and avoid uploading it from environments that contain secrets

## [1.1.0] - 2026-12-25

### Fixed
- Review-tier heals (confidence between `reviewFloorThreshold` and `confidenceThreshold`) are now applied, logged as needing review, and allow the test to continue
- `count()` returns `0` and `isVisible()` returns `false` when an element is absent, matching native Playwright semantics
- Locator resolution no longer waits a hardcoded 5 seconds before healing; a fast `probeTimeout` is used, then the caller/configured `timeout` is honored
- `noHealPatterns` now match whole selector tokens, so `#checkout-btn` is healed while `#check-btn` and assertion selectors stay excluded
- `getByRole(..., { name: /sign in/i })` and other RegExp shorthand locators preserve the regular expression and its flags

### Added
- `timeout`, `probeTimeout`, and `failOnReview` configuration options
- Opt-in strict mode: `failOnReview: true` records a review-tier heal and fails the test before the action runs
- Vitest unit tests for similarity scoring, confidence tiers, `noHealPatterns`, RegExp selectors, absence queries, and timeout defaults
- Playwright integration tests covering real locator healing
- CI installs Chromium and runs lint, build, and the new test suite
- Dev dependency `@playwright/test` bumped to a release that can install Chromium on current GitHub `ubuntu-latest` runners
- CI and `engines` now require Node.js 20+, matching Playwright 1.66 and `better-sqlite3` 12

## [1.0.0] - 2026-06-08

### Added
- Core self-healing engine with six-dimension similarity scoring
- `HealablePage` and `HealableLocator` wrappers for Playwright's Page/Locator
- Playwright test fixtures (`healablePage`) for drop-in usage
- SQLite-based snapshot store for element state persistence
- Custom Playwright reporter with HTML dashboard and JSON export
- Confidence-based healing tiers: auto-heal, needs-review, and rejected
- Safety guardrails: per-test and per-run heal limits, no-heal patterns
- CLI initializer (`npx self-healing-init`)
- Full TypeScript type definitions
- Configurable similarity weights, thresholds, and feature flags
- `createHealablePage()` helper for non-fixture integration
