# Basic Usage Example

A minimal Playwright + PSH suite, structured as a Page Object Model.

```
examples/basic-usage/
├── pages/
│   ├── LoginPage.ts        # locators, actions, and assertions for the login screen
│   └── DashboardPage.ts    # locators, actions, and assertions for the dashboard
├── app/                    # small sample app (login, dashboard, settings, profile)
├── server.js               # static server for the sample app
├── tests/
│   ├── fixtures.ts         # registers page objects as Playwright fixtures
│   └── login.spec.ts       # test cases that call action methods only
└── playwright.config.ts
```

Tests never declare locators — they call `loginPage.login(...)`.

## Setup

```bash
cd examples/basic-usage
npm install
npx playwright install
```

No separate init step. PSH creates `.healing-data/` on first run.

## Strict CI (optional)

To fail the run until every heal has been reviewed, add `maxUnreviewedHeals: 0` to `healingConfig` and enable the `playwright-self-healing/reporter` reporter. After reviewing the suggested page-object patches in the healing report, approve the heals from the last report with `npx self-healing-approve`.

## Run

```bash
npx playwright test
```

Playwright starts the sample app from `server.js` automatically.
