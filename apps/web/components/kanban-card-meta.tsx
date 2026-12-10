"use client";

import { useTranslation } from "react-i18next";
import { useActiveWorkspaceRepositories } from "@/components/kanban-card-repositories";
import { useAppStore } from "@/components/state-provider";
import { getTaskPRsForCurrentWorkspace } from "@/hooks/domains/github/use-task-pr-tooltip-hydration";
import { intlLocale } from "@/lib/i18n/formats";
import {
  checksChip,
  formatDiff,
  pickPR,
  repoShortName,
  type CardState,
  type ChecksChip,
} from "@/lib/kanban/card-meta";
import { isTaskPriority, TASK_PRIORITY_LABEL_KEYS } from "@/lib/tasks/task-priority";
import { taskPRInfoFromSummary } from "@/lib/task-pr-info";
import { cn } from "@/lib/utils";
import type { Task } from "@/components/kanban-card-types";
import type { TaskPR } from "@/lib/types/github";
import type { Repository } from "@/lib/types/http";

export function useKanbanCardPR(taskId: string): TaskPR | null {
  return pickPR(useAppStore((s) => getTaskPRsForCurrentWorkspace(s, taskId)));
}

/** The plugin's mono stack: Geist Mono first, then the app's mono fonts. */
const MONO_FONT =
  "[font-family:'Geist_Mono',var(--font-geist-mono,var(--font-mono,ui-monospace)),monospace]";

/** Repository short names, primary first, then " #<PR>" when the task has one. */
function refText(task: Task, repositories: Repository[], pr: TaskPR | null): string {
  const byId = new Map(repositories.map((repo) => [String(repo.id), repo.name]));
  const ids = [
    task.repositoryId,
    ...[...(task.repositories ?? [])]
      .sort((a, b) => a.position - b.position)
      .map((link) => link.repository_id),
  ];
  const names: string[] = [];
  for (const id of ids) {
    const name = id ? repoShortName(byId.get(String(id)) ?? "") : "";
    if (name && !names.includes(name)) names.push(name);
  }
  const prNumber = pr?.pr_number ?? taskPRInfoFromSummary(task.statusSummary)?.number;
  const prefix = names.join(", ");
  if (!prNumber) return prefix;
  return `${prefix}${prefix ? " " : ""}#${prNumber}`;
}

/** Three signal bars; the tall one is dark only for high and critical priority. */
function KanbanCardPriorityBars({ priority }: { priority?: Task["priority"] }) {
  const { t } = useTranslation();
  const level = isTaskPriority(priority) ? priority : "medium";
  const high = level === "high" || level === "critical";
  return (
    <svg
      data-testid="kanban-card-priority-indicator"
      data-priority={level}
      role="img"
      aria-label={t("kanban:priorityIndicatorLabel", {
        priority: t(TASK_PRIORITY_LABEL_KEYS[level]),
      })}
      viewBox="0 0 16 16"
      className="h-[13px] w-[13px] flex-none"
    >
      <rect x={2} y={10} width={3} height={4} rx={1} fill="#55554f" />
      <rect x={6.5} y={6} width={3} height={8} rx={1} fill="#55554f" />
      <rect x={11} y={2} width={3} height={12} rx={1} fill={high ? "#55554f" : "#d6d6d0"} />
    </svg>
  );
}

export function KanbanCardRefRow({ task, pr }: { task: Task; pr: TaskPR | null }) {
  const repositories = useActiveWorkspaceRepositories();
  return (
    <div className="flex items-center gap-[6px]" data-testid="kanban-card-ref-row">
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-[11px] leading-[1.3] text-[#6b6b66] dark:text-muted-foreground",
          MONO_FONT,
        )}
      >
        {refText(task, repositories, pr)}
      </span>
      <KanbanCardPriorityBars priority={task.priority} />
    </div>
  );
}

const NEXT_ROW_TONE: Record<"needs" | "working" | "waiting", { text: string; dot: string }> = {
  needs: {
    text: "text-[#8a4300] dark:text-amber-400",
    dot: "bg-[#d9730d] dark:bg-amber-400",
  },
  working: {
    text: "text-[#1f4fa8] dark:text-blue-400",
    dot: "bg-[#2f5fd0] dark:bg-blue-400 motion-safe:animate-pulse",
  },
  // A lead waiting on its cards: the muted tone, not the "needs you" amber.
  waiting: {
    text: "text-[#6b6b66] dark:text-muted-foreground",
    dot: "bg-[#6b6b66] dark:bg-muted-foreground",
  },
};

export function KanbanCardNextRow({
  task,
  state,
  waitingOnCards = null,
}: {
  task: Task;
  state: CardState;
  waitingOnCards?: number | null;
}) {
  const { t } = useTranslation();
  if (state !== "needs" && state !== "working" && state !== "waiting") return null;
  let text: string;
  if (state === "waiting") {
    text = t("kanban:homeBoard.waitingOnCards", { count: waitingOnCards ?? 0 });
  } else if (state === "needs") {
    text = t("kanban:homeBoard.nextNeedsYou");
  } else {
    text = t("kanban:homeBoard.agentIsWorking", {
      agent: task.primaryAgentName || t("kanban:homeBoard.agentFallback"),
    });
  }
  const tone = NEXT_ROW_TONE[state];
  return (
    <div
      data-testid="kanban-card-next-row"
      className={cn("flex items-start gap-[6px] text-[11px] leading-[1.4]", tone.text)}
    >
      <span
        aria-hidden="true"
        className={cn("mt-[4px] h-[6px] w-[6px] flex-none rounded-[3px]", tone.dot)}
      />
      <span>{text}</span>
    </div>
  );
}

const STATE_CHIP_KEYS: Record<Exclude<CardState, "">, string> = {
  needs: "kanban:homeBoard.chipNeedsYou",
  working: "kanban:homeBoard.chipAgentWorking",
  waiting: "kanban:homeBoard.waitingOnCards",
  done: "kanban:homeBoard.chipDone",
};

const CHECKS_TONE_CLASS: Record<ChecksChip["tone"], string> = {
  bad: "bg-[#fbe3e0] text-[#a1281d] dark:bg-destructive/15 dark:text-destructive",
  good: "bg-[#e4f3e8] text-[#1e6b3a] dark:bg-emerald-500/15 dark:text-emerald-400",
  neutral: "bg-[#f0f0ec] text-[#44443f] dark:bg-muted dark:text-muted-foreground",
};

const CHIP_CLASS = "rounded-[5px] px-[6px] py-px";

export function KanbanCardStatusRow({
  task,
  state,
  pr,
  waitingOnCards = null,
}: {
  task: Task;
  state: CardState;
  pr: TaskPR | null;
  waitingOnCards?: number | null;
}) {
  const { t } = useTranslation();
  const checks = checksChip(pr);
  const diff = pr ? formatDiff(pr.additions, pr.deletions) : "";
  const ago = task.updatedAt ? formatCardAge(task.updatedAt, t("common:justNow")) : "";
  // With a diff, chips stay on one line and diff + time move to the next, 6px below.
  const nextLine = diff ? "mt-[6px]" : undefined;
  return (
    <div
      data-testid="kanban-card-status-row"
      className={cn(
        "flex flex-wrap items-center gap-x-[5px] text-[11px]",
        diff ? "gap-y-0" : "gap-y-[5px]",
      )}
    >
      {state && (
        <span
          data-testid="kanban-card-state-chip"
          className={cn(CHIP_CLASS, CHECKS_TONE_CLASS.neutral)}
        >
          {state === "waiting"
            ? t(STATE_CHIP_KEYS.waiting, { count: waitingOnCards ?? 0 })
            : t(STATE_CHIP_KEYS[state])}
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
        <span
          className={cn(
            "whitespace-nowrap text-[#55554f] dark:text-muted-foreground",
            MONO_FONT,
            nextLine,
          )}
        >
          {diff}
        </span>
      )}
      <span className={cn("flex-1", nextLine)} />
      {ago && (
        <span
          className={cn("whitespace-nowrap text-[#6b6b66] dark:text-muted-foreground", nextLine)}
        >
          {ago}
        </span>
      )}
    </div>
  );
}

const AGE_UNITS: readonly (readonly ["minute" | "hour" | "day", number])[] = [
  ["day", 24 * 60],
  ["hour", 60],
  ["minute", 1],
];

/** Compact age, as the board plugin drew it: "now", "5 min", "20 hr", "2 days". */
export function formatCardAge(iso: string, nowLabel: string, now: number = Date.now()): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  if (minutes < 1) return nowLabel;
  const [unit, size] = AGE_UNITS.find(([, m]) => minutes >= m) ?? AGE_UNITS[2];
  return new Intl.NumberFormat(intlLocale(), {
    style: "unit",
    unit,
    unitDisplay: unit === "day" ? "long" : "short",
  }).format(Math.floor(minutes / size));
}
