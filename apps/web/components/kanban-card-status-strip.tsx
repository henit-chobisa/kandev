"use client";

import { useTranslation } from "react-i18next";
import { IconAlertCircle, IconLock, IconSubtask } from "@tabler/icons-react";
import { Badge } from "@kandev/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@kandev/ui/tooltip";
import { AssigneeBadge } from "@/components/kanban-card-assignee-badge";
import { useAppStore } from "@/components/state-provider";
import { useTaskById } from "@/hooks/domains/kanban/use-task-by-id";
import { canShowHumanAssignee } from "@/lib/auth/human-assignee";
import { cn } from "@/lib/utils";
import { dropTitlePrefix, sharedTitlePrefix } from "@/lib/kanban/title-prefix";
import type { RepositoryChip, Task } from "@/components/kanban-card";

const REPO_CHIPS_VISIBLE = 2;

function RepoChip({ chip }: { chip: RepositoryChip }) {
  const badge = (
    <span
      data-testid="task-repo-chip"
      title={chip.path}
      className="shrink-0 rounded-sm bg-muted/60 px-1 py-px text-[9px] font-medium text-muted-foreground leading-tight max-w-[8rem] truncate"
    >
      {chip.label}
    </span>
  );
  if (!chip.path) return badge;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{badge}</TooltipTrigger>
      <TooltipContent side="top" align="start">
        <span className="max-w-[22rem] break-all text-xs">{chip.path}</span>
      </TooltipContent>
    </Tooltip>
  );
}

function OverflowRepoTooltip({ chips }: { chips: RepositoryChip[] }) {
  return (
    <div className="flex max-w-[24rem] flex-col gap-1 text-xs">
      {chips.map((chip) => (
        <div key={`${chip.label}:${chip.path ?? ""}`} className="min-w-0">
          <div className="font-medium">{chip.label}</div>
          {chip.path && <div className="break-all text-muted-foreground">{chip.path}</div>}
        </div>
      ))}
    </div>
  );
}

export function RepoChipRow({ chips }: { chips: RepositoryChip[] }) {
  if (chips.length === 0) return null;
  const visible = chips.slice(0, REPO_CHIPS_VISIBLE);
  const overflow = chips.slice(REPO_CHIPS_VISIBLE);
  return (
    <div className="mb-1 flex items-center gap-1 min-w-0 overflow-hidden">
      {visible.map((chip) => (
        <RepoChip key={`${chip.label}:${chip.path ?? ""}`} chip={chip} />
      ))}
      {overflow.length > 0 && (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="shrink-0 rounded-sm bg-muted px-1 py-px text-[9px] font-medium text-muted-foreground/80">
              +{overflow.length}
            </span>
          </TooltipTrigger>
          <TooltipContent side="top" align="start">
            <OverflowRepoTooltip chips={overflow} />
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

export function KanbanCardRelationship({ task }: { task: Task }) {
  const { t } = useTranslation();
  const parentTitle = useTaskById(task.parentTaskId)?.title ?? null;

  if (!task.parentTaskId) return null;
  // Matches ParentSection's fallback (task-title-hover-card.tsx) so the two
  // "show the parent relationship" surfaces don't diverge when the parent
  // title isn't resolvable from the store.
  const relationshipTitle = parentTitle ?? t("task:subtask");

  return (
    <div
      data-testid="task-parent-relationship"
      title={relationshipTitle}
      className="mt-1 flex min-w-0 items-center gap-1 text-[10px] text-muted-foreground"
    >
      <IconSubtask className="h-3 w-3 shrink-0" />
      <span className="shrink-0 font-medium">{t("kanban:subtaskOf")}</span>
      <span className="min-w-0 truncate">{relationshipTitle}</span>
    </div>
  );
}

/**
 * The blockers a card still waits for: every predecessor not yet resolved,
 * named without the "Group: " prefix they share with this card's own title.
 */
function openBlockerNames(task: Task): string[] {
  const refs = task.dependsOn ?? [];
  const open = refs.filter((ref) => ref.status !== "resolved");
  return (open.length > 0 ? open : refs).map((ref) => {
    const name = ref.title || ref.id;
    return dropTitlePrefix(name, sharedTitlePrefix([name, task.title]));
  });
}

/**
 * Blocked badge — the card-level signal that this task waits for other cards.
 * It names them ("Waits for Run API, throwaway UI"); the title lists them all
 * when the chip truncates. A card whose agent is already working says
 * "Started early · waits for …": it is not blocked, it just has an order.
 * A failed predecessor (chain halted, needs a human) stays red.
 */
function BlockedBadge({ task }: { task: Task }) {
  const { t } = useTranslation();
  const failed = task.blockedReason === "failed";
  const names = openBlockerNames(task).join(", ");
  const allNames = (task.dependsOn ?? []).map((ref) => ref.title || ref.id).join(", ");
  const working = task.primarySessionState === "RUNNING" || task.primarySessionState === "STARTING";
  let label: string;
  if (failed) label = t("kanban:blockedFailed");
  else if (!names) label = t("kanban:blockedByCount", { count: task.dependsOn?.length ?? 0 });
  else if (working) label = t("kanban:startedEarlyWaitsFor", { tasks: names });
  else label = t("kanban:waitsForTasks", { tasks: names });
  return (
    <span
      className={cn(
        // The card's quiet pill (KanbanCardStatusRow's state chip): muted fill,
        // no border, 11px, 5px radius; never wider than the card, the names
        // truncate inside it. Red only when the chain halted.
        "inline-flex min-w-0 max-w-full items-center gap-1 rounded-[5px] px-[6px] py-px text-[11px] font-normal",
        failed
          ? "bg-[#fbe3e0] text-[#a1281d] dark:bg-destructive/15 dark:text-destructive"
          : "bg-[#f0f0ec] text-[#44443f] dark:bg-muted dark:text-muted-foreground",
      )}
      title={
        failed
          ? t("kanban:blockedPredecessorFailed", { tasks: allNames })
          : t("kanban:blockedByTasksTitle", { tasks: allNames })
      }
      data-testid="kanban-card-blocked-badge"
    >
      <IconLock className="size-3 shrink-0" />
      <span className="min-w-0 truncate">{label}</span>
    </span>
  );
}

function hasCardBadges(
  task: Task,
  hidden: { sessionCount?: boolean; queuedStep?: boolean },
  showHumanAssignee: boolean,
): boolean {
  return Boolean(
    (!hidden.sessionCount && task.sessionCount && task.sessionCount > 1) ||
    task.reviewStatus === "changes_requested" ||
    task.reviewStatus === "pending" ||
    (!hidden.queuedStep && task.queuedForStepId) ||
    (showHumanAssignee && task.assigneeUserId) ||
    task.blocked,
  );
}

/**
 * `hideSessionCount` is for a surface that already renders the session count
 * elsewhere in its own layout (the pipeline row's information column), so the
 * badge would be the task's second one. The card renders it here.
 * `hideQueuedStep` is for a board whose column already lists queued tasks.
 */
export function KanbanCardBadges({
  task,
  hideSessionCount,
  hideQueuedStep,
  className,
}: {
  task: Task;
  hideSessionCount?: boolean;
  hideQueuedStep?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const showHumanAssignee = useAppStore((s) => canShowHumanAssignee(s.auth));
  const showRow = hasCardBadges(
    task,
    { sessionCount: hideSessionCount, queuedStep: hideQueuedStep },
    showHumanAssignee,
  );

  if (!showRow) return null;

  return (
    <div className={cn("flex flex-wrap items-center justify-end gap-2 mt-1 min-w-0", className)}>
      {task.blocked && <BlockedBadge task={task} />}
      {showHumanAssignee && task.assigneeUserId && <AssigneeBadge userId={task.assigneeUserId} />}
      {!hideQueuedStep && task.queuedForStepId && (
        <Badge
          variant="secondary"
          className="text-xs h-5"
          title={t("kanban:queuedForStep", {
            step:
              task.queuedForStepTitle ??
              t("kanban:workflowStepFallback", { stepId: task.queuedForStepId }),
          })}
        >
          {t("kanban:queuedForStep", {
            step: task.queuedForStepTitle ?? t("kanban:nextCapacity"),
          })}
        </Badge>
      )}
      {!hideSessionCount && (task.sessionCount ?? 0) > 1 && (
        <Badge variant="secondary" className="text-xs h-5">
          {t("kanban:sessionCount", { count: task.sessionCount })}
        </Badge>
      )}
      {task.reviewStatus === "pending" && task.state !== "IN_PROGRESS" && (
        <div className="flex items-center gap-1 text-amber-700 dark:text-amber-600">
          <IconAlertCircle className="h-3.5 w-3.5" />
          <span className="text-[10px] font-medium">{t("kanban:approvalRequired")}</span>
        </div>
      )}
      {task.reviewStatus === "changes_requested" && (
        <Badge
          variant="outline"
          className="border-amber-500 text-amber-600 bg-amber-50 dark:bg-amber-950/50 text-xs h-5"
        >
          {t("kanban:changesRequested")}
        </Badge>
      )}
    </div>
  );
}
