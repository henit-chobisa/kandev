import { describe, expect, it } from "vitest";
import type { Task } from "@/components/kanban-card-types";
import type { TaskPR } from "@/lib/types/github";
import {
  cardState,
  checksChip,
  formatDiff,
  pickPR,
  repoShortName,
  workflowAttention,
} from "./card-meta";

function task(overrides: Partial<Task> = {}): Task {
  return { id: "t", title: "t", workflowStepId: "step-1", ...overrides };
}

function pr(overrides: Partial<TaskPR> = {}): TaskPR {
  return {
    state: "open",
    checks_state: "",
    checks_total: 0,
    checks_passing: 0,
    additions: 0,
    deletions: 0,
    ...overrides,
  } as TaskPR;
}

describe("cardState", () => {
  it.each([
    ["session waiting for input", task({ primarySessionState: "WAITING_FOR_INPUT" }), false, "needs"],
    ["changes requested", task({ reviewStatus: "changes_requested" }), false, "needs"],
    ["pending action", task({ taskPendingAction: { kind: "x" } as never }), false, "needs"],
    ["running session", task({ primarySessionState: "RUNNING" }), false, "working"],
    ["starting session", task({ primarySessionState: "STARTING" }), false, "working"],
    ["last step wins", task({ primarySessionState: "WAITING_FOR_INPUT" }), true, "done"],
    ["nothing", task(), false, ""],
  ])("%s", (_label, input, isLast, expected) => {
    expect(cardState(input, isLast)).toBe(expected);
  });
});

describe("workflowAttention", () => {
  const needs = task({ primarySessionState: "WAITING_FOR_INPUT" });
  const working = task({ primarySessionState: "RUNNING" });
  const onLast = task({ workflowStepId: "last", primarySessionState: "WAITING_FOR_INPUT" });

  it.each([
    ["needs outrank working", [needs, needs, working], { count: 2, tone: "needs" }],
    ["only working", [working], { count: 1, tone: "working" }],
    ["none", [task()], null],
    ["last-step tasks ignored", [onLast, working], { count: 1, tone: "working" }],
  ])("%s", (_label, tasks, expected) => {
    expect(workflowAttention(tasks, "last")).toEqual(expected);
  });
});

describe("checksChip and pickPR", () => {
  it.each([
    ["failing", pr({ checks_total: 5, checks_passing: 4, checks_state: "failure" }), "bad"],
    ["all passing", pr({ checks_total: 5, checks_passing: 5, checks_state: "success" }), "good"],
    ["pending", pr({ checks_total: 5, checks_passing: 3, checks_state: "pending" }), "neutral"],
  ])("%s", (_label, input, tone) => {
    expect(checksChip(input)?.tone).toBe(tone);
  });

  it("returns null without checks", () => {
    expect(checksChip(pr())).toBeNull();
  });

  it("picks the open PR before the first", () => {
    const open = pr({ id: "open" });
    expect(pickPR([pr({ id: "merged", state: "merged" }), open])).toBe(open);
    expect(pickPR([])).toBeNull();
  });
});

describe("formatDiff and repoShortName", () => {
  it.each([
    [1234, 56, "+1,234 −56"],
    [0, 0, ""],
  ])("formatDiff(%d, %d)", (add, del, expected) => {
    expect(formatDiff(add, del)).toBe(expected);
  });

  it("keeps the last path segment", () => {
    expect(repoShortName("org/repo")).toBe("repo");
    expect(repoShortName("repo")).toBe("repo");
  });
});
