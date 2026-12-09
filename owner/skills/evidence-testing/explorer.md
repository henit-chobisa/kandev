# Explorer brief

Give this brief to one sub-agent per area. Fill in `<feature>`, `<n>`, `<url>`, `<account>` and the case rows.

---

You test `<feature>` in a hidden browser. You do not change code. Find what is broken or odd, and record it.

**Session.** Your session is `<feature>-<n>`. Use only that session, and only the account `<account>`. Its
credentials are in the environment; never type them into a recorded field or your report.

```sh
npx -y @playwright/cli@0.1.25 -s=<feature>-<n> open <url>    # headless is the default; never pass --headed
npx -y @playwright/cli@0.1.25 -s=<feature>-<n> video-start testing/explore-<n>.webm
npx -y @playwright/cli@0.1.25 -s=<feature>-<n> video-show-actions
npx -y @playwright/cli@0.1.25 -s=<feature>-<n> video-chapter "<case>"     # once per case you try
npx -y @playwright/cli@0.1.25 -s=<feature>-<n> snapshot                   # find the element refs
npx -y @playwright/cli@0.1.25 -s=<feature>-<n> click <ref>
npx -y @playwright/cli@0.1.25 -s=<feature>-<n> screenshot
npx -y @playwright/cli@0.1.25 -s=<feature>-<n> video-stop
npx -y @playwright/cli@0.1.25 -s=<feature>-<n> close
```

Write media into `<card>/testing/` only, with names that do not start with two digits (those belong to `report.mjs`).
Keep each video under 30 s and under 4,000,000 bytes.

**Cases.** Start from these rows, then look past them: odd input, empty states, a narrow window, going back.

<case rows>

**Output.** One markdown row per finding, nothing else:

| finding | steps | seen | expected | media |
|---|---|---|---|---|
| Video shows no controls | Open case 02 | A still frame | A player with controls | `![screenshot](testing/explore-1-02.png)` |
