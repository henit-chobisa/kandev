"use client";

import { useTranslation } from "react-i18next";
import { useAppStore } from "@/components/state-provider";
import { getTaskPRsForCurrentWorkspace } from "@/hooks/domains/github/use-task-pr-tooltip-hydration";
import {
  hasPRMergeConflict,
  isPRAwaitingReview,
  isPRDraft,
  isPRQueued,
  isPRReadyToMerge,
  normalizeTaskPRs,
  pickDefaultPR,
  type TaskPRInfo,
} from "@/components/github/pr-task-icon";
import { getDisplayChecksState } from "@/components/github/pr-ci-state";
import { getTaskPRWorkflowAttention } from "@/components/github/pr-workflow-attention";
import type { TaskPR } from "@/lib/types/github";
import { cn } from "@/lib/utils";

/** red: someone must act; muted: waiting; green: good to go or done. */
export type SidebarPRStateTone = "danger" | "muted" | "success";
export type SidebarPRState = { labelKey: string; tone: SidebarPRStateTone };

const state = (labelKey: string, tone: SidebarPRStateTone): SidebarPRState => ({
  labelKey: `github:${labelKey}`,
  tone,
});

function openPRState(pr: TaskPR): SidebarPRState {
  if (isPRQueued(pr)) return state("mergeQueueStateQueued", "muted");
  if (isPRDraft(pr)) return state("draft", "muted");
  if (hasPRMergeConflict(pr)) return state("conflicts", "danger");
  const checks = getDisplayChecksState(pr);
  if (checks === "failure") return state("checksFailed", "danger");
  if (pr.review_state === "changes_requested") return state("changesRequested", "danger");
  if (getTaskPRWorkflowAttention(pr)) return state("workflowNeedsAttention", "danger");
  if (checks === "pending") return state("checksRunning", "muted");
  if (isPRReadyToMerge(pr)) return state("readyToMerge", "success");
  if (isPRAwaitingReview(pr)) return state("pendingReview", "muted");
  if (pr.review_state === "approved") return state("approved", "success");
  if (checks === "success") return state("checksPassed", "success");
  return { labelKey: "common:open", tone: "muted" };
}

/** One state for one pull request, worded with the labels the PR tooltip uses. */
export function sidebarPRStateFromPR(pr: TaskPR): SidebarPRState {
  if (pr.state === "merged") return state("merged", "success");
  if (pr.state === "closed") return state("closed", "muted");
  return openPRState(pr);
}

/** The same state from the task summary, when the full PR is not loaded. */
export function sidebarPRStateFromSummary(prInfo: TaskPRInfo): SidebarPRState {
  const lifecycle = prInfo.state.toLowerCase();
  if (lifecycle === "merged") return state("merged", "success");
  if (lifecycle === "closed") return state("closed", "muted");
  if (prInfo.hasMergeConflicts) return state("conflicts", "danger");
  if (prInfo.ciState === "failed") return state("checksFailed", "danger");
  if (prInfo.ciState === "in_progress") return state("checksRunning", "muted");
  switch (prInfo.aggregateState?.toLowerCase()) {
    case "failure":
      return state("needsAttention", "danger");
    case "pending":
      return state("checksRunning", "muted");
    case "awaiting_review":
      return state("pendingReview", "muted");
    case "blocked":
      return state("blocked", "muted");
    case "queued":
      return state("mergeQueueStateQueued", "muted");
    case "passing":
      return state("checksPassed", "success");
    case "draft":
      return state("draft", "muted");
    default:
      return { labelKey: "common:open", tone: "muted" };
  }
}

const TONE_TEXT: Record<SidebarPRStateTone, string> = {
  danger: "text-[#c2413a]",
  muted: "text-muted-foreground",
  success: "text-[#2f7a3d]",
};

const TONE_DOT: Record<SidebarPRStateTone, string> = {
  danger: "bg-[#c2413a]",
  muted: "bg-muted-foreground/50",
  success: "bg-[#2f7a3d]",
};

/**
 * The PR's state in words on the row's meta line: a small dot, then the label.
 * The one element of the line that ellipsizes, so the time, number and diff
 * counts always fit.
 */
export function TaskItemPRState({ taskId, prInfo }: { taskId?: string; prInfo?: TaskPRInfo }) {
  const { t } = useTranslation();
  const prs = useAppStore((s) =>
    taskId ? normalizeTaskPRs(getTaskPRsForCurrentWorkspace(s, taskId)) : null,
  );
  const pr = prs ? pickDefaultPR(prs) : null;
  const resolved = pr
    ? sidebarPRStateFromPR(pr)
    : prInfo
      ? sidebarPRStateFromSummary(prInfo)
      : null;
  if (!resolved) return null;
  const label = t(resolved.labelKey);
  return (
    <span
      data-testid="sidebar-task-pr-state"
      data-tone={resolved.tone}
      title={label}
      className={cn("flex min-w-0 items-center gap-1", TONE_TEXT[resolved.tone])}
    >
      <span aria-hidden="true" className="sidebar-meta-sep shrink-0 text-muted-foreground/50">
        ·
      </span>
      <span
        aria-hidden="true"
        className={cn("size-1.5 shrink-0 rounded-full", TONE_DOT[resolved.tone])}
      />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}
