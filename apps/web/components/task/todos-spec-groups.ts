import type { TaskSpecFile } from "@/lib/api";
import { resolveStatus, type TodoDisplayItem } from "./chat/todo-indicator";

export type SpecTodoRow = { todo: TodoDisplayItem; text: string; n: number };

export type SpecGroup = {
  key: string;
  /** "core", "task" (T<n>.md) or "other" (todos naming no spec file). */
  kind: "core" | "task" | "other";
  taskNumber: number;
  file: TaskSpecFile | null;
  title: string;
  rows: SpecTodoRow[];
  done: number;
};

// A todo names its spec file by a prefix: "Core: ..." or "T2: ...".
const TODO_PREFIX = /^\s*(core|t(\d+))\s*:\s*/i;
const FILE_NAME = /^(core|t(\d+))\.md$/i;
const HEADING = /^#\s+(.+?)\s*#*\s*$/m;
// "# T2 — Versions on the API" shows as "Versions on the API".
const HEADING_PREFIX = /^(core|t\d+)\s*[—–:-]\s*/i;
const OTHER_KEY = "other"; // i18n-exempt: group key, not copy

function keyOf(match: RegExpMatchArray): string {
  return match[2] ? `t${Number(match[2])}` : "core";
}

function headingTitle(content: string): string {
  const heading = HEADING.exec(content)?.[1] ?? "";
  return heading.replace(HEADING_PREFIX, "").replace(/[`*_]/g, "").trim();
}

function groupForFile(file: TaskSpecFile): SpecGroup | null {
  const match = file.name.match(FILE_NAME);
  if (!match) return null;
  return {
    key: keyOf(match),
    kind: match[2] ? "task" : "core",
    taskNumber: match[2] ? Number(match[2]) : 0,
    file,
    title: headingTitle(file.content),
    rows: [],
    done: 0,
  };
}

/**
 * Groups todos by the spec file their prefix names, in file order (core, then
 * T1..TN), with untagged todos last under "other". Rows are numbered in
 * display order and lose their prefix; a prefix naming no file stays as text.
 */
export function buildSpecGroups(todos: TodoDisplayItem[], files: TaskSpecFile[]): SpecGroup[] {
  const groups = files.map(groupForFile).filter((g): g is SpecGroup => g !== null);
  const byKey = new Map(groups.map((g) => [g.key, g]));
  const other: SpecGroup = {
    key: OTHER_KEY,
    kind: "other",
    taskNumber: 0,
    file: null,
    title: "",
    rows: [],
    done: 0,
  };
  for (const todo of todos) {
    const match = todo.text.match(TODO_PREFIX);
    const group = (match && byKey.get(keyOf(match))) || other;
    const text = group === other ? todo.text : todo.text.slice(match?.[0].length ?? 0);
    group.rows.push({ todo, text, n: 0 });
    if (resolveStatus(todo) === "completed") group.done += 1;
  }
  const ordered = other.rows.length > 0 ? [...groups, other] : groups;
  let n = 0;
  for (const group of ordered) for (const row of group.rows) row.n = ++n;
  return ordered;
}
