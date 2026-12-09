import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.join(here, "..", "scripts", "report.mjs");
const bundle = path.join(here, "..", "..", "..", "..", "plugins", "documents", "ui", "bundle.js");

// A Playwright JSON report: one pass with a leading case number, one nested failure
// without one, one skip. Attachments are fake files in a temp dir.
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "report-test-"));
  const card = path.join(dir, "card");
  fs.mkdirSync(path.join(card, "testing"), { recursive: true });
  const att = (name, body) => { const p = path.join(dir, name); fs.writeFileSync(p, body); return p; };
  const media = (n) => [
    { name: "screenshot", contentType: "image/png", path: att(n + ".png", "png" + n) },
    { name: "video", contentType: "video/webm", path: att(n + ".webm", "webm" + n) },
    { name: "trace", contentType: "application/zip", path: att(n + ".zip", "zip") },
  ];
  const report = {
    suites: [{
      title: "docs.spec.ts",
      specs: [{ title: "03 Opens the panel", tests: [{ results: [
        { status: "failed", duration: 900, error: { message: "first try" }, attachments: [] },
        { status: "passed", duration: 1234, attachments: media("a") },
      ] }] }],
      suites: [{
        title: "media",
        specs: [
          { title: "Shows | a video!", tests: [{ results: [{ status: "timedOut", duration: 500, error: { message: "\u001b[31mTimeout 5000ms\u001b[39m exceeded" }, attachments: media("b") }] }] },
          { title: "later", tests: [{ results: [{ status: "skipped", duration: 0, attachments: media("c") }] }] },
        ],
      }],
    }],
  };
  fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(report));
  // Stale files from an older run: a case file is removed, anything else stays.
  fs.writeFileSync(path.join(card, "testing", "09-old.png"), "old");
  fs.writeFileSync(path.join(card, "testing", "notes.txt"), "keep");
  return { dir, card };
}

const run = (args) => execFileSync(process.execPath, [script, ...args], { encoding: "utf8" });

const WANT = `# Testing: Documents

| # | case | result | time |
|---|---|---|---|
| 03 | Opens the panel | pass | 1.2 s |
| 02 | media › Shows / a video! | fail | 0.5 s |
| 03 | media › later | skip | 0.0 s |

## 03. Opens the panel

Result: pass, 1.2 s

![screenshot](testing/03-opens-the-panel.png)

![video](testing/03-opens-the-panel.webm)

## 02. media › Shows / a video!

Result: fail, 0.5 s

![screenshot](testing/02-media-shows-a-video.png)

![video](testing/02-media-shows-a-video.webm)

\`\`\`
Timeout 5000ms exceeded
\`\`\`

## 03. media › later

Result: skip

## Bugs found and fixed

## Explorer findings
`;

test("T4.1 report.mjs writes testing.md and copies each attachment once", () => {
  const { dir, card } = fixture();
  const out = run(["--report", path.join(dir, "results.json"), "--card", card, "--title", "Documents"]);
  assert.equal(fs.readFileSync(path.join(card, "testing.md"), "utf8"), WANT);
  assert.deepEqual(fs.readdirSync(path.join(card, "testing")).sort(), [
    "02-media-shows-a-video.png", "02-media-shows-a-video.webm", "03-opens-the-panel.png", "03-opens-the-panel.webm", "notes.txt",
  ]);
  assert.equal(fs.readFileSync(path.join(card, "testing", "03-opens-the-panel.webm"), "utf8"), "webma");
  assert.match(out, /^testing\.md: 3 cases, 1 pass, 1 fail; 4 media files \(0\.0 MB\)$/m);
  assert.throws(() => run(["--report", path.join(dir, "nope.json"), "--card", card]), /status 1|Command failed/);
  assert.throws(() => run(["--report", path.join(dir, "results.json"), "--card", path.join(dir, "missing")]), /status 1|Command failed/);
});

test("T4.2 the Documents panel reads every media line report.mjs writes", async () => {
  const { dir, card } = fixture();
  run(["--report", path.join(dir, "results.json"), "--card", card, "--title", "Documents"]);
  let def;
  globalThis.window = { registerKandevPlugin: (_id, d) => { def = d; } };
  await import(bundle);
  const doc = def.internals.buildDoc({ id: "file:testing.md", title: "Testing", by: "x", file: "testing.md", text: fs.readFileSync(path.join(card, "testing.md"), "utf8") });
  const media = doc.blocks.filter((b) => b.k === "media");
  assert.deepEqual(media.map((b) => b.kind), ["img", "video", "img", "video"]);
  for (const b of media) {
    assert.match(b.src, /^testing\/\d{2}-[a-z0-9-]{1,40}\.(png|webm)$/, b.src);
    assert.ok(fs.existsSync(path.join(card, b.src)), b.src);
  }
  assert.equal(doc.blocks.filter((b) => b.k === "p" && b.text.includes("![")).length, 0);
});
