/**
 * Short labels for tool rows. A row shows "tail · gates-run3.out", never the raw command; the
 * full text rides the row's tooltip.
 */

const SEGMENT_SPLIT = /\s*(?:&&|\|\||;|\|)\s*/;
const ENV_ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const WRAPPERS = new Set(["sudo", "env", "time", "nohup", "exec", "command", "rtk", "proxy"]);

function basename(token: string): string {
  const clean = token.replace(/^['"]|['"]$/g, "").replace(/\/+$/, "");
  return clean.slice(clean.lastIndexOf("/") + 1) || clean;
}

function looksLikePath(token: string): boolean {
  return !token.startsWith("-") && !token.startsWith("<") && /[/.]/.test(token);
}

function segmentLabel(segment: string): string | null {
  const tokens = segment.split(/\s+/).filter(Boolean);
  while (tokens.length && (ENV_ASSIGNMENT.test(tokens[0]) || WRAPPERS.has(tokens[0]))) {
    tokens.shift();
  }
  const [first, ...rest] = tokens;
  if (!first) return null;
  const word = basename(first);
  const path = [...rest].reverse().find(looksLikePath);
  return path ? `${word} · ${basename(path)}` : word;
}

/** "cd /a && tail -5 /tmp/x/gates-run3.out" → "tail · gates-run3.out". */
export function shortCommandLabel(command: string): string {
  const firstLine = command.trim().split("\n")[0] ?? "";
  const segments = firstLine.split(SEGMENT_SPLIT).filter(Boolean);
  const work = segments.filter((segment) => !/^cd(\s|$)/.test(segment));
  const label = segmentLabel(work[0] ?? segments[0] ?? "");
  return label ?? firstLine;
}

/** "Write /Users/me/project/notes.md" → "Write · notes.md"; titles without a path stay. */
export function shortToolTitle(title: string): string {
  const match = /^(\S+(?:\s\S+)?)\s+((?:~|\/|\.\.?\/)\S*)(.*)$/.exec(title.trim());
  if (!match) return title;
  const [, verb, path, tail] = match;
  return `${verb} · ${basename(path)}${tail}`;
}
