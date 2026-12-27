# Basic Usage Example

This example demonstrates how to integrate PSH (`playwright-self-healing`) into an existing Playwright test suite.

## Setup

```bash
cd examples/basic-usage
npm install
npx playwright install
npx self-healing-init
```

## Run

```bash
npx playwright test
```

## What's Here

- `playwright.config.ts` — Shows how to configure the reporter and healing options
- `tests/login.spec.ts` — Example tests using `healablePage`
