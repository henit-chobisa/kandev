# Case table

Write it to `<card>/testing-cases.md` before any test runs. 4 to 30 rows per feature. One row per behaviour, not one
row per click: "the user can rename a task" is one row, not three rows for click, type and save.

| # | case | steps | expected | account |
|---|---|---|---|---|
| 01 | Opens at the asked file | Agent calls open_panel with `file: testing.md` | Documents is focused, testing.md is selected | owner |
| 02 | Shows a case video | Scroll to case 01 | The video loads and plays inline | owner |
| 03 | Refuses a path out of the folder | GET `webhooks/media?file=../x.png` | 400 with an error message | owner |

- `#` is the case number. The Playwright test for the row is named `NN <case>`, so `report.mjs` keeps the same number.
- `account` is a label (`owner`, `member`, `guest`), not a login. Each explorer and each worker logs in with the
  account behind the label. Its credentials come from the environment and are never written in this table, in
  testing.md or in a recorded field.
- `expected` is what a person sees or what the API returns. Write it so a failure is clear without the code.
