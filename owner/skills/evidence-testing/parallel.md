# Parallel Playwright run

One test per case row, named `NN <case>`. Each test logs in with its row's account from the environment.

`playwright.config.ts`:

```ts
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  fullyParallel: true,
  retries: 0,
  use: {
    headless: true,
    video: "on",
    screenshot: "on",
    trace: "retain-on-failure",
    viewport: { width: 1280, height: 720 },
  },
  reporter: [["json", { outputFile: "results.json" }]],
});
```

The config sets no `workers`; the run line sets them. Run:

```sh
PLAYWRIGHT_JSON_OUTPUT_NAME=results.json npx playwright test --reporter=json --workers=4 --fully-parallel
```

Then:

```sh
node ~/.claude/skills/evidence-testing/scripts/report.mjs --report results.json --card <card> --title <feature>
```

Keep each test under 30 s: at 1280x720 a 17 s video is about 1.8 MB, and the Documents panel shows files up to
4,000,000 bytes.
