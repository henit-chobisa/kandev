"use client";

import { useTranslation } from "react-i18next";
import { useAppStore } from "@/components/state-provider";
import { getTaskPRsForCurrentWorkspace } from "@/hooks/domains/github/use-task-pr-tooltip-hydration";
import { formatRelative } from "@/lib/i18n/formats";
import {
  checksChip,
  formatDiff,
  pickPR,
  repoShortName,
  type CardState,
  type ChecksChip,
} from "@/lib/kanban/card-meta";
import { taskPRInfoFromSummary } from "@/lib/task-pr-info";
import { TASK_PRIORITY_LABEL_KEYS, isTaskPriority } from "@/lib/tasks/task-priority";
import { cn } from "@/lib/utils";
import type { RepositoryChip, Task } from "@/components/kanban-card-types";
import type { TaskPR } from "@/lib/types/github";

const BAR_FILLED = "bg-[#55554f] dark:bg-foreground";
const BAR_EMPTY = "bg-[#d6d6d0] dark:bg-muted";

export function useKanbanCardPR(taskId: string): TaskPR | null {
  return pickPR(useAppStore((s) => getTaskPRsForCurrentWorkspace(s, taskId)));
}

function PriorityBars({ priority }: { priority: Task["priority"] }) {
  const { t } = useTranslation();
  const level = isTaskPriority(priority) ? priority : "medium";
  const strong = level === "high" || level === "critical";
  return (
    <span
      role="img"
      aria-label={t("kanban:priorityIndicatorLabel", {
        priority: t(TASK_PRIORITY_LABEL_KEYS[level]),
      })}
      data-testid="kanban-card-priority-bars"
      className="flex h-[13px] w-[13px] flex-none items-end gap-px px-px"
    >
      <span className={cn("h-1/3 flex-1 rounded-[1px]", BAR_FILLED)} />
      <span className={cn("h-2/3 flex-1 rounded-[1px]", BAR_FILLED)} />
      <span className={cn("h-full flex-1 rounded-[1px]", strong ? BAR_FILLED : BAR_EMPTY)} />
    </span>
  );
}

function refText(task: Task, chips: RepositoryChip[], pr: TaskPR | null): string {
  const names: string[] = [];
  for (const chip of chips) {
    const name = repoShortName(chip.label);
    if (name && !names.includes(name)) names.push(name);
  }
  const prNumber = pr?.pr_number ?? taskPRInfoFromSummary(task.statusSummary)?.number;
  const prefix = names.join(", ");
  if (!prNumber) return prefix;
  return `${prefix}${prefix ? " " : ""}#${prNumber}`;
}

export function KanbanCardRefRow({
  task,
  repositoryChips,
  pr,
}: {
  task: Task;
  repositoryChips: RepositoryChip[];
  pr: TaskPR | null;
}) {
  return (
    <div className="flex items-center gap-1.5" data-testid="kanban-card-ref-row">
      <span className="min-w-0 flex-1 truncate font-mono text-[11px] leading-[1.3] text-[#6b6b66] dark:text-muted-foreground">
        {refText(task, repositoryChips, pr)}
      </span>
      <PriorityBars priority={task.priority} />
    </div>
  );
}

export function KanbanCardNextRow({ task, state }: { task: Task; state: CardState }) {
  const { t } = useTranslation();
  if (state !== "needs" && state !== "working") return null;
  const needs = state === "needs";
  const text = needs
    ? t("kanban:homeBoard.nextNeedsYou")
    : t("kanban:homeBoard.agentIsWorking", {
        agent: task.primaryAgentName || t("kanban:homeBoard.agentFallback"),
      });
  return (
    <div
      data-testid="kanban-card-next-row"
      className={cn(
        "flex items-start gap-1.5 text-[11px] leading-[1.4]",
        needs ? "text-[#8a4300] dark:text-amber-400" : "text-[#1f4fa8] dark:text-blue-400",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "mt-1 h-1.5 w-1.5 flex-none rounded-[3px]",
          needs ? "bg-[#d9730d] dark:bg-amber-400" : "bg-[#2f5fd0] dark:bg-blue-400",
          !needs && "motion-safe:animate-pulse",
        )}
      />
      <span>{text}</span>
    </div>
  );
}

const STATE_CHIP_KEYS: Record<Exclude<CardState, "">, string> = {
  needs: "kanban:homeBoard.chipNeedsYou",
  working: "kanban:homeBoard.chipAgentWorking",
  done: "kanban:homeBoard.chipDone",
};

const CHECKS_TONE_CLASS: Record<ChecksChip["tone"], string> = {
  bad: "bg-[#fbe3e0] text-[#a1281d] dark:bg-destructive/15 dark:text-destructive",
  good: "bg-[#e4f3e8] text-[#1e6b3a] dark:bg-emerald-500/15 dark:text-emerald-400",
  neutral: "bg-[#f0f0ec] text-[#44443f] dark:bg-muted dark:text-muted-foreground",
};

const CHIP_CLASS = "rounded-[5px] px-1.5 py-px";

export function KanbanCardStatusRow({
  task,
  state,
  pr,
}: {
  task: Task;
  state: CardState;
  pr: TaskPR | null;
}) {
  const { t } = useTranslation();
  const checks = checksChip(pr);
  const diff = pr ? formatDiff(pr.additions, pr.deletions) : "";
  const ago = task.updatedAt ? formatRelative(task.updatedAt) : "";
  return (
    <div
      data-testid="kanban-card-status-row"
      className="flex flex-wrap items-center gap-[5px] text-[11px]"
    >
      {state && (
        <span
          data-testid="kanban-card-state-chip"
          className={cn(CHIP_CLASS, CHECKS_TONE_CLASS.neutral)}
        >
          {t(STATE_CHIP_KEYS[state])}
        </span>
      )}
      {checks && (
        <span
          data-testid="kanban-card-checks-chip"
          className={cn(CHIP_CLASS, CHECKS_TONE_CLASS[checks.tone])}
        >
          {t("kanban:homeBoard.checks", { passing: checks.passing, total: checks.total })}
        </span>
      )}
      {diff && <span aria-hidden="true" className="h-0 basis-full" />}
      {diff && (
        <span className="whitespace-nowrap font-mono text-[#55554f] dark:text-muted-foreground">
          {diff}
        </span>
      )}
      <span className="flex-1" />
      {ago && (
        <span className="whitespace-nowrap text-[#6b6b66] dark:text-muted-foreground">{ago}</span>
      )}
    </div>
  );
}
