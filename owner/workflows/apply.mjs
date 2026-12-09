#!/usr/bin/env node
// Puts the evidence blocks of dev-loop-v2.md into the Dev Loop v2 step prompts.
// Node 20, no dependencies. A dry run by default: it reads each step and prints the
// new prompt's diff. With --apply it sends the new prompts.
//
//   node apply.mjs [--url http://127.0.0.1:38429] [--workflow <id>] [--apply]
//
// KANDEV_TOKEN, when set, is sent as a bearer token. It is never printed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const START = "<!-- evidence:start -->";
const END = "<!-- evidence:end -->";
const here = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const args = { url: "http://127.0.0.1:38429", workflow: "33cd428c-4435-4afa-8c30-1a0d63e8fa12", apply: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--apply") args.apply = true;
    else if ((argv[i] === "--url" || argv[i] === "--workflow") && i + 1 < argv.length) args[argv[i].slice(2)] = argv[++i];
    else throw new Error("usage: apply.mjs [--url <base>] [--workflow <id>] [--apply]");
  }
  args.url = args.url.replace(/\/$/, "");
  return args;
}

// One { name, id, block } per "## <step>" section of dev-loop-v2.md.
function readBlocks() {
  const text = fs.readFileSync(path.join(here, "dev-loop-v2.md"), "utf8");
  const re = /^## (.+)\nStep id: `([0-9a-f-]{36})`\n\n(<!-- evidence:start -->[\s\S]*?<!-- evidence:end -->)/gm;
  const out = [];
  for (let m; (m = re.exec(text)); ) out.push({ name: m[1].trim(), id: m[2], block: m[3] });
  if (out.length === 0) throw new Error("dev-loop-v2.md has no step blocks");
  return out;
}

// The prompt with the block between the markers replaced, or added at the end.
function withBlock(prompt, block) {
  const a = prompt.indexOf(START);
  const b = prompt.indexOf(END, a);
  if (a >= 0 && b >= 0) return prompt.slice(0, a) + block + prompt.slice(b + END.length);
  return prompt.replace(/\s*$/, "") + (prompt.trim() ? "\n\n" : "") + block + "\n";
}

function diff(before, after) {
  const a = before.split("\n"), b = after.split("\n");
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return [`@@ line ${i + 1}`, ...a.slice(i, a.length - j).map((l) => "- " + l), ...b.slice(i, b.length - j).map((l) => "+ " + l)].join("\n");
}

async function call(args, method, id, body) {
  const headers = { "Content-Type": "application/json" };
  if (process.env.KANDEV_TOKEN) headers.Authorization = "Bearer " + process.env.KANDEV_TOKEN;
  const r = await fetch(`${args.url}/api/v1/workflow/steps/${encodeURIComponent(id)}`, { method, headers, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`${method} step ${id}: HTTP ${r.status}`);
  return r.json();
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  for (const s of readBlocks()) {
    const got = await call(args, "GET", s.id);
    const step = got.step || got;
    if (step.workflow_id !== args.workflow) throw new Error(`step ${s.name} (${s.id}) is not in workflow ${args.workflow}`);
    const before = step.prompt || "";
    const after = withBlock(before, s.block);
    if (after === before) { console.log(`${s.name}: no change`); continue; }
    console.log(`${s.name} (${s.id}):\n${diff(before, after)}\n`);
    if (args.apply) {
      await call(args, "PUT", s.id, { prompt: after });
      console.log(`${s.name}: applied`);
    }
  }
  if (!args.apply) console.log("Dry run: nothing sent. Add --apply to send the prompts.");
}

main().catch((e) => { console.error("apply.mjs: " + e.message); process.exit(1); });
