---
name: evidence-testing
description: Test a feature with evidence the owner can see. Map the cases in a table, run hidden browsers and one parallel Playwright run, then write testing.md with a screenshot and a video per case into the card folder and open it in the Documents panel. Use in the Build step's proof, or when asked to test a feature with screenshots and videos.
---

# Evidence testing

The result is `<card>/testing.md` and `<card>/testing/*`: one pass/fail section per case with its screenshot and
video inline. The card folder is `~/Documents/projects/factory/<task id>/`. The Documents panel opens it with no click.

## 1. Map

Write the case table into `<card>/testing-cases.md`. The format is in `cases.md`: 4 to 30 rows per feature, one row
per behaviour, not one row per click.

## 2. Run

1. **Explorers.** Start one sub-agent per area with the brief in `explorer.md`. Each one has its own `playwright-cli`
   session and its own account. They run at the same time and look past the table for bugs.
2. **Parallel run.** Write one Playwright test per case row, named `NN <case>` (for example `02 opens at file`). Use
   the config in `parallel.md` and run it once. Fix the bugs you find and run again.

## 3. Report

1. `node ~/.claude/skills/evidence-testing/scripts/report.mjs --report results.json --card <card> --title <feature>`.
   It prints `testing.md: N cases, P pass, F fail; M media files (X.Y MB)`.
2. Fill in the two last sections of testing.md: `## Bugs found and fixed` and `## Explorer findings`.
3. Last, call `open_panel_kandev {kind: "plugin", plugin_id: "kandev-plugin-documents", panel: "documents", params: {file: "testing.md"}}`.

## Rules

- Headless only. Never pass `--headed`.
- One session and one account per explorer. Never share a session between two agents.
- Media cap: 4,000,000 bytes per file. Keep each case under 30 s, or its video shows as a 413 line instead of a player.
  `report.mjs` prints a `warning:` line for each file over the cap.
- Secrets come from the environment. Never type a password or a token into the case table, testing.md, a test title or
  a recorded field.
