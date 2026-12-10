import type { Task } from "@/components/kanban-card-types";
import type { TaskPR } from "@/lib/types/github";
import { leadWaitingOnCards, type LeadWaitingChild } from "@/lib/tasks/lead-waiting";
import { needsAction } from "@/lib/utils/needs-action";

export type CardState = "needs" | "working" | "waiting" | "done" | "";
export type AttentionTone = "needs" | "working";
export type WorkflowAttention = { count: number; tone: AttentionTone };
export type ChecksChip = { passing: number; total: number; tone: "bad" | "good" | "neutral" };

type CardStateTask = Pick<
  Task,
  | "state"
  | "taskPendingAction"
  | "statusSummary"
  | "reviewStatus"
  | "primarySessionState"
  | "workflowStepId"
>;

/**
 * A card on the workflow's last step is done before any session state applies.
 * A lead waiting on its live child cards (lib/tasks/lead-waiting) is "waiting",
 * not "needs": `waitingOnCards` is that function's answer for this card.
 */
export function cardState(
  task: CardStateTask,
  isLastStep: boolean,
  waitingOnCards: number | null = null,
): CardState {
  if (isLastStep) return "done";
  if (waitingOnCards !== null) return "waiting";
  if (needsAction(task) || task.primarySessionState === "WAITING_FOR_INPUT") return "needs";
  const session = task.primarySessionState;
  if (session === "RUNNING" || session === "STARTING") return "working";
  return "";
}

type LeadCardTask = Pick<
  Task,
  "primarySessionState" | "foregroundActivity" | "taskPendingAction" | "statusSummary"
>;

/** Board-card adapter for leadWaitingOnCards: maps the card's fields onto the rule. */
export function cardLeadWaitingOnCards(
  task: LeadCardTask,
  children: readonly LeadWaitingChild[] | null | undefined,
): number | null {
  const pending =
    task.statusSummary != null ? task.statusSummary.pending_action : task.taskPendingAction;
  return leadWaitingOnCards(
    {
      sessionState: task.primarySessionState,
      foregroundActivity: task.foregroundActivity,
      hasPendingClarification: pending === "clarification",
      hasPendingPermission: pending === "permission",
    },
    children,
  );
}

/**
 * Tasks that need the user outrank tasks with a working agent. A lead waiting
 * on its cards counts as neither.
 */
export function workflowAttention<T extends CardStateTask>(
  tasks: readonly T[],
  lastStepId: string | null | undefined,
  waitingOnCardsOf: (task: T) => number | null = () => null,
): WorkflowAttention | null {
  let needs = 0;
  let working = 0;
  for (const task of tasks) {
    const state = cardState(task, task.workflowStepId === lastStepId, waitingOnCardsOf(task));
    if (state === "needs") needs += 1;
    else if (state === "working") working += 1;
  }
  if (needs > 0) return { count: needs, tone: "needs" };
  if (working > 0) return { count: working, tone: "working" };
  return null;
}

export function pickPR(prs: readonly TaskPR[] | null | undefined): TaskPR | null {
  if (!prs || prs.length === 0) return null;
  return prs.find((pr) => pr.state === "open") ?? prs[0];
}

export function checksChip(pr: TaskPR | null | undefined): ChecksChip | null {
  if (!pr || !pr.checks_total) return null;
  const passing = pr.checks_passing ?? 0;
  const total = pr.checks_total;
  if (pr.checks_state === "failure") return { passing, total, tone: "bad" };
  if (passing === total) return { passing, total, tone: "good" };
  return { passing, total, tone: "neutral" };
}

/** Diff text uses the en-US digit grouping and a minus sign, or "" without changes. */
export function formatDiff(additions: number, deletions: number): string {
  const add = additions || 0;
  const del = deletions || 0;
  if (add === 0 && del === 0) return "";
  return `+${add.toLocaleString("en-US")} −${del.toLocaleString("en-US")}`;
}

export function repoShortName(name: string): string {
  return name.slice(name.lastIndexOf("/") + 1);
}
