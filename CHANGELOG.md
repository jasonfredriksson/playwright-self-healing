# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-25

### Fixed
- Review-tier heals (confidence between `reviewFloorThreshold` and `confidenceThreshold`) are now applied, logged as needing review, and allow the test to continue
- `count()` returns `0` and `isVisible()` returns `false` when an element is absent, matching native Playwright semantics
- Locator resolution no longer waits a hardcoded 5 seconds before healing; a fast `probeTimeout` is used, then the caller/configured `timeout` is honored
- `noHealPatterns` now match whole selector tokens, so `#checkout-btn` is healed while `#check-btn` and assertion selectors stay excluded
- `getByRole(..., { name: /sign in/i })` and other RegExp shorthand locators preserve the regular expression and its flags

### Added
- `timeout`, `probeTimeout`, and `failOnReview` configuration options
- Opt-in strict mode: `failOnReview: true` applies/records a review-tier heal and then fails the test
- Vitest unit tests for similarity scoring, confidence tiers, `noHealPatterns`, RegExp selectors, absence queries, and timeout defaults
- Playwright integration tests covering real locator healing
- CI installs Chromium and runs lint, build, and the new test suite
- Dev dependency `@playwright/test` bumped to a release that can install Chromium on current GitHub `ubuntu-latest` runners
- CI and `engines` now require Node.js 20+, matching Playwright 1.66 and `better-sqlite3` 12

## [1.0.0] - 2025-XX-XX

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
