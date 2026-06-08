# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
