#!/usr/bin/env node
// Turns a Playwright JSON report into <card>/testing.md and <card>/testing/* so the
// Documents panel shows one pass/fail section per case with its screenshot and video.
// Node 20, no dependencies.
//
//   node report.mjs --report results.json --card <card dir> [--title <feature>]
import fs from "node:fs";
import path from "node:path";

const MAX_MEDIA_BYTES = 4_000_000;
const CASE_FILE_RE = /^\d{2}-[a-z0-9-]{1,40}\.(png|jpe?g|webm|mp4)$/;
const ANSI_RE = /\x1b\[[0-9;]*m/g;
const KINDS = ["screenshot", "video"];

function fail(msg) {
  console.error("report.mjs: " + msg);
  process.exit(1);
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const m = /^--(report|card|title)$/.exec(argv[i]);
    if (!m || i + 1 >= argv.length) fail("usage: report.mjs --report <results.json> --card <dir> [--title <feature>]");
    args[m[1]] = argv[++i];
  }
  if (!args.report || !args.card) fail("--report and --card are required");
  return args;
}

// Every spec at every suite level, in report order. The root suite is the spec
// file, so its title is left out of the case title.
function walk(suite, trail, out) {
  for (const spec of suite.specs || []) {
    for (const t of spec.tests || []) out.push({ trail, title: spec.title, test: t });
  }
  for (const child of suite.suites || []) walk(child, trail.concat(child.title), out);
  return out;
}

function slugOf(title) {
  const s = title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "");
  return s || "case";
}

function statusOf(raw) {
  if (raw === "passed") return "pass";
  if (raw === "skipped") return "skip";
  return "fail";
}

// One case: NN is a leading number in the test's own title, else its 1-based place in the walk.
function toCase({ trail, title, test }, index) {
  const results = test.results || [];
  const last = results[results.length - 1] || {};
  const lead = /^(\d{1,2})[\s.:)-]+(.*)$/.exec(title);
  const nn = String(lead ? Number(lead[1]) : index + 1).padStart(2, "0");
  const name = trail.concat(lead ? lead[2] : title).join(" › ").replace(/\|/g, "/");
  const status = statusOf(last.status);
  const error = status === "fail" ? ((last.error && last.error.message) || (last.errors || []).map((e) => e.message).join("\n") || "").replace(ANSI_RE, "").trim() : "";
  return { nn, name, slug: slugOf(name), status, duration: last.duration || 0, error, attachments: status === "skip" ? [] : last.attachments || [] };
}

const seconds = (ms) => (ms / 1000).toFixed(1) + " s";

// Copies the first screenshot and the first video of a case; returns their card-relative paths.
function copyMedia(c, card, written) {
  const out = [];
  for (const kind of KINDS) {
    const a = c.attachments.find((x) => x.name === kind && x.path && fs.existsSync(x.path));
    if (!a) continue;
    const ext = path.extname(a.path).toLowerCase() || (kind === "video" ? ".webm" : ".png");
    const rel = "testing/" + c.nn + "-" + c.slug + ext;
    fs.copyFileSync(a.path, path.join(card, rel));
    written.set(path.basename(rel), fs.statSync(path.join(card, rel)).size);
    out.push({ kind, rel });
  }
  return out;
}

function render(title, cases) {
  const lines = ["# Testing: " + title, "", "| # | case | result | time |", "|---|---|---|---|"];
  for (const c of cases) lines.push(`| ${c.nn} | ${c.name} | ${c.status} | ${seconds(c.duration)} |`);
  for (const c of cases) {
    lines.push("", `## ${c.nn}. ${c.name}`, "", c.status === "skip" ? "Result: skip" : `Result: ${c.status}, ${seconds(c.duration)}`);
    for (const m of c.media) lines.push("", `![${m.kind}](${m.rel})`);
    if (c.error) lines.push("", "```", c.error, "```");
  }
  lines.push("", "## Bugs found and fixed", "", "## Explorer findings", "");
  return lines.join("\n");
}

// Removes case media files left by an older run. Only regular files directly in
// testing/ whose names look like case files; never a symlink or a folder.
function removeStale(dir, written) {
  for (const name of fs.readdirSync(dir)) {
    if (written.has(name) || !CASE_FILE_RE.test(name)) continue;
    const p = path.join(dir, name);
    if (fs.lstatSync(p).isFile()) fs.unlinkSync(p);
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  let report;
  try {
    report = JSON.parse(fs.readFileSync(args.report, "utf8"));
  } catch (e) {
    fail("could not read the report " + args.report + ": " + e.message);
  }
  let isDir = false;
  try { isDir = fs.statSync(args.card).isDirectory(); } catch {}
  if (!isDir) fail("--card is not an existing folder: " + args.card);

  const media = path.join(args.card, "testing");
  fs.mkdirSync(media, { recursive: true });
  const written = new Map();
  const cases = (report.suites || []).flatMap((s) => walk(s, [], [])).map(toCase);
  for (const c of cases) c.media = copyMedia(c, args.card, written);
  removeStale(media, written);

  const target = path.join(args.card, "testing.md");
  const tmp = path.join(args.card, ".testing.md." + process.pid + ".tmp");
  fs.writeFileSync(tmp, render(args.title || "Playwright run", cases));
  fs.renameSync(tmp, target);

  const pass = cases.filter((c) => c.status === "pass").length;
  const failed = cases.filter((c) => c.status === "fail").length;
  const bytes = [...written.values()].reduce((a, b) => a + b, 0);
  console.log(`testing.md: ${cases.length} cases, ${pass} pass, ${failed} fail; ${written.size} media files (${(bytes / 1e6).toFixed(1)} MB)`);
  for (const [name, size] of written) {
    if (size > MAX_MEDIA_BYTES) console.log(`warning: testing/${name} is over 4,000,000 bytes`);
  }
}

main();
