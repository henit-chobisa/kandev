import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Everything src/main.tsx reaches through static imports lands in the entry's
// modulepreload graph, so every route pays for it before first paint. The
// editor and markdown stacks must stay behind a dynamic import().
const WEB_ROOT = path.resolve(import.meta.dirname, "..");
const ALIASES: Array<[string, string]> = [
  ["@/", WEB_ROOT],
  ["@kandev/ui", path.join(WEB_ROOT, "../packages/ui/src")],
  ["@kandev/theme", path.join(WEB_ROOT, "../packages/theme/src")],
  ["@kandev/types", path.join(WEB_ROOT, "../packages/types/src")],
];
const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx", "/index.js"];
const STATIC_IMPORT =
  /^\s*(?:import|export)\s+(?!type\b)([^;]*?)\s+from\s+["']([^"']+)["']|^\s*import\s+["']([^"']+)["']/gm;
const TYPE_ONLY_CLAUSE = /^\{\s*(?:type\s+[^,}]+,?\s*)+\}$/;
const DEFERRED_PACKAGES = [
  "@monaco-editor/",
  "monaco-editor",
  "@tiptap/",
  "react-markdown",
  "katex",
  "rehype-katex",
  "mermaid",
  "shiki",
];

function resolveSpecifier(spec: string, from: string): string | null {
  const alias = ALIASES.find(
    ([prefix]) => spec === prefix.replace(/\/$/, "") || spec.startsWith(prefix),
  );
  let base: string;
  if (alias) base = path.join(alias[1], spec.slice(alias[0].length));
  else if (spec.startsWith(".")) base = path.resolve(path.dirname(from), spec);
  else return `pkg:${spec}`;
  const ext = EXTENSIONS.find((e) => existsSync(base + e) && statSync(base + e).isFile());
  return ext === undefined ? null : base + ext;
}

function staticImports(file: string): string[] {
  const source = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const found: string[] = [];
  for (const match of source.matchAll(STATIC_IMPORT)) {
    const [, clause, fromSpec, bareSpec] = match;
    if (clause !== undefined && TYPE_ONLY_CLAUSE.test(clause.trim())) continue;
    const resolved = resolveSpecifier(fromSpec ?? bareSpec, file);
    if (resolved) found.push(resolved);
  }
  return found;
}

/** Shortest static import chain from the entry to each deferred package. */
function deferredChains(entry: string): string[] {
  const parent = new Map<string, string | null>([[entry, null]]);
  const queue = [entry];
  const chains: string[] = [];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (file.startsWith("pkg:")) continue;
    for (const dep of staticImports(file)) {
      if (parent.has(dep)) continue;
      parent.set(dep, file);
      if (DEFERRED_PACKAGES.some((pkg) => dep.startsWith(`pkg:${pkg}`))) {
        const chain: string[] = [];
        for (let at: string | null | undefined = dep; at; at = parent.get(at)) {
          chain.unshift(path.relative(WEB_ROOT, at));
        }
        chains.push(chain.join(" -> "));
      }
      queue.push(dep);
    }
  }
  return chains;
}

describe("entry module graph", () => {
  it("reaches no editor or markdown package through static imports", () => {
    expect(deferredChains(path.join(WEB_ROOT, "src/main.tsx"))).toEqual([]);
  });
});
