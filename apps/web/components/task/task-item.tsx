"use client";

import { memo, type ReactNode } from "react";
import { IconChevronDown } from "@tabler/icons-react";
import { cn } from "@/lib/utils";
import { computeRowIndent, resolveRowDepth } from "@/lib/sidebar/row-indent";
import { QueuedPromptCount, TaskItemStatsRow } from "./task-item-stats-row";
import { TaskItemPRState } from "./task-item-pr-state";
import { MRTaskIcon } from "@/components/gitlab/mr-task-icon";
import { RegisteredChangeRequestTaskIcon } from "@/components/integrations/registered-change-request-task-icon";
import { useTaskColor } from "@/hooks/use-task-color";
import {
  manualTaskColorPresentation,
  resolveTaskItemColor,
  type TaskMarkerPresentation,
} from "@/lib/task-color-presentation";
import type { TaskColor } from "@/lib/task-colors";
import type {
  ForegroundActivity,
  TaskPriority,
  TaskState,
  TaskSessionState,
} from "@/lib/types/http";
import { RemoteCloudTooltip } from "./remote-cloud-tooltip";
import { TaskRowMetadata } from "./task-row-plugin-slots";
import { ScrollOnOverflow } from "@kandev/ui/scroll-on-overflow";
import { useTranslation } from "react-i18next";
import { TaskItemComparisonUnavailable } from "./task-item-comparison-unavailable";
import type { WipQueueStatus } from "@/lib/kanban/wip-queue";
import type {
  TaskStatusSummaryLaunchQueue,
  TaskStatusSummaryQuotaWait,
} from "@/lib/types/task-status-summary";
import type { TaskWaitReason } from "@/lib/ui/waiting-reason";
import { TaskItemLeadingBadges } from "./task-item-leading-badges";
import {
  resolveTaskRowPresentation,
  type ResolvedTaskRowPresentation,
} from "./task-row-presentation";
import { TaskItemTrailing, type DiffStats } from "./task-item-trailing";
import { TaskStateIcon } from "./task-state-icon";
import { useIsTitleTruncated } from "@/hooks/use-is-title-truncated";
import { classifyTask } from "./task-classify";
import { TaskItemStepTrack, type StepTrackStep } from "./task-item-step-track";

type TaskItemProps = {
  title: string;
  flag?: ReactNode;
  autopilot?: boolean;
  priority?: TaskPriority;
  state?: TaskState;
  sessionState?: TaskSessionState;
  /**
   * Task-level most-active-wins busy aggregate (ADR-0049) carried on the task
   * record. Drives the sidebar row's generating/background tiers so it agrees
   * with the board card and open-task header instead of re-deriving from a
   * single session's substate.
   */
  foregroundActivity?: ForegroundActivity | null;
  /**
   * True when the task is waiting on the operator to notice, not on the
   * operator to act — a settled session with a positively-sampled background
   * process still live (spec: docs/specs/disambiguate-waiting/spec.md).
   * Outranked by pending-input (permission/clarification) and by an active
   * foregroundActivity.
   */
  parkedOnBackgroundWork?: boolean;
  isArchived?: boolean;
  isPendingRemoval?: boolean;
  isSelected?: boolean;
  /** Whether this row is part of an active multi-selection (distinct from the active-task highlight). */
  isMultiSelected?: boolean;
  onClick?: () => void;
  /**
   * Modifier-aware activation handler. When provided, both mouse clicks and
   * keyboard Enter/Space delegate here (cmd/shift/plain dispatch lives in the
   * parent); `onClick` is the fallback when no selection handler is wired.
   */
  onSelect?: (e: React.MouseEvent | React.KeyboardEvent) => void;
  diffStats?: DiffStats;
  comparisonUnavailable?: boolean;
  isRemoteExecutor?: boolean;
  remoteExecutorId?: string;
  remoteExecutorType?: string;
  remoteExecutorName?: string;
  updatedAt?: string;
  lastActivityAt?: string;
  showActivityTime?: boolean;
  menuOpen?: boolean;
  archiveConfirmation?: ReactNode;
  isDeleting?: boolean;
  taskId?: string;
  /** Drives the `task-row-metadata` plugin slot's `workflowStepId`. */
  workflowStepId?: string | null;
  primarySessionId?: string | null;
  hasPendingClarification?: boolean;
  hasPendingPermission?: boolean;
  /** Live child cards a lead waits on (lib/tasks/lead-waiting), or null. */
  waitingOnCards?: number | null;
  /** True when the task's session was mid-turn when the backend died. */
  interrupted?: boolean;
  parentTaskTitle?: string;
  isSubTask?: boolean;
  /** Whether the task is currently on the final ordered step of its workflow. */
  isOnLastWorkflowStep?: boolean;
  /** The task's workflow steps in order; drives the step track on active rows. */
  workflowSteps?: StepTrackStep[];
  /**
   * Nesting depth in the sidebar tree (0 = root). Drives left indentation so
   * arbitrarily deep subtask trees read as a hierarchy. Falls back to
   * `isSubTask` (depth 1) when omitted.
   */
  depth?: number;
  /** Number of subtasks under this parent task. Only set for parent rows. */
  subtaskCount?: number;
  /** Whether the subtasks of this parent are currently hidden. */
  subtasksCollapsed?: boolean;
  /** Toggles subtask visibility when the chevron is clicked. */
  onToggleSubtasks?: () => void;
  /**
   * The task's repository as a stable slug (or name). A multi-repository task
   * carries its primary repository here for compatibility. The complete
   * ordered repository combination is projected through
   * `TaskSwitcherItem.repositories` for sidebar grouping.
   */
  repositoryPath?: string;
  /**
   * Whether this row should name its repository. False when the list is grouped
   * by repository, where the section header already says it.
   */
  showRepository?: boolean;
  prInfo?: { number: number; state: string; aggregateState?: string };
  /** Number of prompts currently en-queued for this task (mail badge). */
  queuedCount?: number;
  /** Destination-resident WIP queue status, separate from queued prompts. */
  wipQueue?: WipQueueStatus;
  launchQueue?: TaskStatusSummaryLaunchQueue | null;
  quotaWait?: TaskStatusSummaryQuotaWait | null;
  waitReason?: TaskWaitReason | null;
  issueInfo?: { url: string; number: number };
  isPinned?: boolean;
  agentErrorMessage?: string | null;
  /** Show the unread dot; the shared row resolves setting and selection. */
  hasUnreadMessages?: boolean;
  automaticColor?: TaskMarkerPresentation;
  taskRowPresentation?: import("@/lib/state/slices/ui/sidebar-task-row-presentation").SidebarTaskRowPresentation;
};

function handleTaskItemKeyDown(
  e: React.KeyboardEvent<HTMLDivElement>,
  onSelect: ((e: React.KeyboardEvent) => void) | undefined,
  onClick: (() => void) | undefined,
  isPendingRemoval?: boolean,
): void {
  if (e.key !== "Enter" && e.key !== " ") return;
  if (e.target instanceof Element) {
    const button = e.target.closest("button");
    if (button && e.currentTarget.contains(button)) return;
  }
  e.preventDefault();
  if (isPendingRemoval) return;
  // Keyboard activation mirrors mouse: when a selection-aware handler is wired,
  // Enter/Space toggles/extends the selection just like a click would.
  if (onSelect) onSelect(e);
  else onClick?.();
}

/** State attributes for the row: active-task (`aria-current`) + multi-selected. */
function taskItemStateAttrs(isSelected: boolean, isMultiSelected: boolean) {
  return {
    "data-active": isSelected ? "true" : "false",
    "data-multiselected": isMultiSelected ? "true" : undefined,
    "aria-current": isSelected ? ("true" as const) : undefined,
    // Surface the multi-selected state to assistive tech.
    "aria-selected": isMultiSelected ? true : undefined,
  };
}

function taskItemRowClassName(
  isSelected: boolean,
  isMultiSelected: boolean,
  isRoot: boolean,
  hasDetails: boolean,
): string {
  // The selected row is a card; unselected rows keep a clear border of the
  // same width so selecting a row never shifts its content.
  const rowSurfaceClass = isSelected
    ? "border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
    : "border-transparent bg-transparent hover:bg-foreground/[0.05]";

  return cn(
    "group relative mx-2 my-0.5 flex w-[calc(100%-1rem)] gap-2 rounded-[8px] border py-2 pr-2 text-left text-sm outline-none cursor-pointer focus-visible:ring-2 focus-visible:ring-ring",
    hasDetails ? "items-start" : "items-center",
    "transition-colors duration-75",
    rowSurfaceClass,
    // When a row is multi-selected, keep the active background when applicable
    // and add only the existing selection ring for the multi-selection state.
    isMultiSelected && !isSelected && "bg-primary/5",
    isMultiSelected && "ring-1 ring-inset ring-primary/40",
    isRoot && "pl-2",
  );
}

/** Mouse uses the modifier-aware `onSelect`; falls back to the plain `onClick`. */
function taskItemRowClick(
  onSelect: ((e: React.MouseEvent | React.KeyboardEvent) => void) | undefined,
  onClick: (() => void) | undefined,
  isPendingRemoval?: boolean,
): (e: React.MouseEvent) => void {
  return (e) => {
    if (isPendingRemoval) return;
    if (onSelect) onSelect(e);
    else onClick?.();
  };
}

function pendingRemovalRowProps(isPendingRemoval?: boolean) {
  if (!isPendingRemoval) return {};
  return {
    "aria-busy": true as const,
    "aria-disabled": true as const,
    className: "cursor-wait opacity-60",
  };
}

function TaskItemTitle({ title }: { title: string }) {
  const { ref, isTruncated } = useIsTitleTruncated<HTMLSpanElement>(title);
  return (
    <ScrollOnOverflow
      ref={ref}
      className="sidebar-task-title min-w-0"
      data-testid="task-item-title"
      data-truncated={isTruncated}
    >
      {title}
    </ScrollOnOverflow>
  );
}

type TaskItemContentProps = {
  title: string;
  flag?: ReactNode;
  autopilot?: boolean;
  priority?: TaskPriority;
  taskId?: string;
  workflowStepId?: string | null;
  isRemoteExecutor?: boolean;
  remoteExecutorId?: string;
  remoteExecutorType?: string;
  remoteExecutorName?: string;
  primarySessionId?: string | null;
  isArchived?: boolean;
  isPinned?: boolean;
  repositoryPath?: string;
  prInfo?: { number: number; state: string; aggregateState?: string };
  queuedCount?: number;
  wipQueue?: WipQueueStatus;
  launchQueue?: TaskStatusSummaryLaunchQueue | null;
  issueInfo?: { url: string; number: number };
  agentErrorMessage?: string | null;
  hasUnreadMessages?: boolean;
  comparisonUnavailable?: boolean;
  resolvedTaskRow: ResolvedTaskRowPresentation;
  relativeTime?: string;
  diffStats?: DiffStats;
  menuOpen: boolean;
  stepTrackSteps?: StepTrackStep[];
  stepTrackLive?: boolean;
};

function TaskItemContent({
  title,
  flag,
  autopilot,
  priority,
  taskId,
  workflowStepId,
  isRemoteExecutor,
  remoteExecutorId,
  remoteExecutorType,
  remoteExecutorName,
  primarySessionId,
  isArchived,
  isPinned,
  repositoryPath,
  prInfo,
  queuedCount,
  wipQueue,
  launchQueue,
  issueInfo,
  agentErrorMessage,
  hasUnreadMessages,
  comparisonUnavailable,
  resolvedTaskRow,
  relativeTime,
  diffStats,
  menuOpen,
  stepTrackSteps,
  stepTrackLive,
}: TaskItemContentProps) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="flex items-center gap-1 min-w-0 text-[13px] font-medium text-foreground leading-tight">
        <TaskItemTitle title={title} />
        {flag}
        <TaskItemLeadingBadges
          autopilot={autopilot}
          priority={priority}
          isPinned={isPinned}
          taskId={taskId}
          prInfo={prInfo}
          showChangeRequestStatus={
            resolvedTaskRow.trailing !== "change_request_status" &&
            resolvedTaskRow.trailing !== "none" &&
            !diffStatsInMeta(resolvedTaskRow)
          }
          issueInfo={issueInfo}
          agentErrorMessage={agentErrorMessage}
          hasUnreadMessages={hasUnreadMessages}
        />
        <TaskItemComparisonUnavailable unavailable={comparisonUnavailable} />
        {isRemoteExecutor && (
          <RemoteCloudTooltip
            taskId={taskId ?? ""}
            sessionId={primarySessionId ?? null}
            executorId={remoteExecutorId}
            executorType={remoteExecutorType}
            fallbackName={remoteExecutorName ?? remoteExecutorType}
            iconClassName="h-3 w-3"
          />
        )}
        {isArchived && (
          <span className="rounded px-1 py-px text-[10px] bg-amber-500/15 text-amber-500">
            {t("task:filterDimensionArchived")}
          </span>
        )}
      </span>
      {taskId && resolvedTaskRow.detailsEnabled && (
        <TaskRowMetadata
          taskId={taskId}
          workflowStepId={workflowStepId ?? null}
          surface="sidebar"
        />
      )}
      {resolvedTaskRow.detailsEnabled && (
        <TaskItemStatsRow
          updatedAt={relativeTime}
          repositoryLabel={resolvedTaskRow.showRepository ? repositoryPath : undefined}
          prInfo={resolvedTaskRow.showPullRequestNumber ? prInfo : undefined}
          primarySessionId={primarySessionId}
          wipQueue={wipQueue}
          launchQueue={launchQueue}
          detailOrder={resolvedTaskRow.detailOrder}
          showRelativeTime={resolvedTaskRow.showRelativeTime}
          showRepository={resolvedTaskRow.showRepository}
          showPullRequestNumber={resolvedTaskRow.showPullRequestNumber}
          diffStats={diffStatsInMeta(resolvedTaskRow) ? diffStats : undefined}
          changeRequest={
            diffStatsInMeta(resolvedTaskRow) ? (
              <MetaChangeRequest taskId={taskId} prInfo={prInfo} />
            ) : undefined
          }
          menuOpen={menuOpen}
        />
      )}
      <StepLine
        queuedCount={resolvedTaskRow.detailsEnabled ? queuedCount : undefined}
        stepTrack={
          stepTrackSteps ? (
            <TaskItemStepTrack
              steps={stepTrackSteps}
              currentStepId={workflowStepId}
              primarySessionId={primarySessionId}
              live={stepTrackLive}
            />
          ) : null
        }
      />
    </div>
  );
}

/**
 * The meta line's change-request slot: a GitHub PR shows its state in words
 * (no "PR" pill here), and other change requests (a GitLab MR) keep their icon.
 */
function MetaChangeRequest({
  taskId,
  prInfo,
}: {
  taskId?: string;
  prInfo?: { number: number; state: string; aggregateState?: string };
}) {
  return (
    <>
      <TaskItemPRState taskId={taskId} prInfo={prInfo} />
      {taskId ? (
        <span
          data-testid="sidebar-task-change-request-status"
          className="inline-flex shrink-0 items-center gap-1 empty:hidden"
        >
          <MRTaskIcon taskId={taskId} />
          <RegisteredChangeRequestTaskIcon taskId={taskId} />
        </span>
      ) : null}
    </>
  );
}

/** The third line: the step track on the left, queued prompts in words on the right. */
function StepLine({ stepTrack, queuedCount }: { stepTrack: ReactNode; queuedCount?: number }) {
  if (!stepTrack && !queuedCount) return null;
  return (
    <span data-testid="sidebar-task-step-line" className="flex min-w-0 items-center text-[12px]">
      {stepTrack}
      <QueuedPromptCount count={queuedCount} />
    </span>
  );
}

function TaskItemActions({
  archiveConfirmation,
  resolvedTaskRow,
  diffStats,
  menuOpen,
  effectiveMenuOpen,
  relativeTime,
  taskId,
  prInfo,
}: {
  archiveConfirmation?: ReactNode;
  resolvedTaskRow: ResolvedTaskRowPresentation;
  diffStats?: DiffStats;
  menuOpen: boolean;
  effectiveMenuOpen: boolean;
  relativeTime?: string;
  taskId?: string;
  prInfo?: { number: number; state: string; aggregateState?: string };
}) {
  if (archiveConfirmation) {
    return (
      <div className="min-w-0 basis-full flex items-center justify-end">{archiveConfirmation}</div>
    );
  }
  return (
    <TaskItemTrailing
      trailing={resolvedTaskRow.trailing}
      diffStats={diffStats}
      menuOpen={menuOpen}
      effectiveMenuOpen={effectiveMenuOpen}
      relativeTime={relativeTime}
      taskId={taskId}
      prInfo={prInfo}
      diffStatsInMeta={diffStatsInMeta(resolvedTaskRow)}
    />
  );
}

/** With row details on, git changes sit on the meta line instead of trailing. */
function diffStatsInMeta(resolvedTaskRow: ResolvedTaskRowPresentation): boolean {
  return resolvedTaskRow.detailsEnabled && resolvedTaskRow.trailing === "git_changes";
}

const FINISHED_TASK_STATES = new Set<TaskItemProps["state"]>(["COMPLETED", "CANCELLED"]);

/** The step track shows on every task still moving through its workflow. */
function activeStepTrackSteps(
  state: TaskItemProps["state"],
  isOnLastWorkflowStep: boolean,
  workflowSteps: StepTrackStep[] | undefined,
): StepTrackStep[] | undefined {
  if (isOnLastWorkflowStep || FINISHED_TASK_STATES.has(state)) return undefined;
  return workflowSteps;
}

// eslint-disable-next-line max-lines-per-function
export const TaskItem = memo(function TaskItem({
  title,
  flag,
  autopilot,
  priority,
  state,
  sessionState,
  foregroundActivity,
  parkedOnBackgroundWork,
  isArchived,
  isPendingRemoval,
  isSelected = false,
  isMultiSelected = false,
  onClick,
  onSelect,
  diffStats,
  archiveConfirmation,
  comparisonUnavailable,
  isRemoteExecutor,
  remoteExecutorId,
  remoteExecutorType,
  remoteExecutorName,
  updatedAt,
  lastActivityAt,
  showActivityTime = false,
  menuOpen = false,
  isDeleting,
  taskId,
  workflowStepId,
  primarySessionId,
  hasPendingClarification,
  hasPendingPermission,
  waitingOnCards,
  interrupted,
  isSubTask,
  depth,
  subtaskCount,
  subtasksCollapsed,
  onToggleSubtasks,
  repositoryPath,
  showRepository = true,
  prInfo,
  queuedCount,
  wipQueue,
  launchQueue,
  issueInfo,
  isPinned,
  agentErrorMessage,
  hasUnreadMessages,
  automaticColor,
  quotaWait,
  waitReason,
  isOnLastWorkflowStep = false,
  workflowSteps,
  taskRowPresentation,
}: TaskItemProps) {
  const effectiveMenuOpen = menuOpen || isDeleting === true;
  const pendingProps = pendingRemovalRowProps(isPendingRemoval);
  const resolvedTaskRow = resolveTaskRowPresentation(taskRowPresentation, { showRepository });
  const relativeTime = showActivityTime ? (lastActivityAt ?? updatedAt) : updatedAt;
  const taskColor = useTaskColor(taskId);
  const manualColor = manualTaskColorPresentation(taskColor);
  const indent = computeRowIndent(resolveRowDepth(depth, isSubTask));
  const stepTrackSteps = activeStepTrackSteps(state, isOnLastWorkflowStep, workflowSteps);
  const stepTrackLive = classifyTask(sessionState, state) === "in_progress";

  return (
    <div
      role="button"
      tabIndex={0}
      data-testid="sidebar-task-item"
      data-task-row-id={taskId}
      {...pendingProps}
      {...taskItemStateAttrs(isSelected, isMultiSelected)}
      onClick={taskItemRowClick(onSelect, onClick, isPendingRemoval)}
      onKeyDown={(e) => handleTaskItemKeyDown(e, onSelect, onClick, isPendingRemoval)}
      style={indent.depth > 0 ? { paddingLeft: indent.paddingLeftPx } : undefined}
      className={cn(
        taskItemRowClassName(
          isSelected,
          isMultiSelected,
          indent.depth === 0,
          resolvedTaskRow.detailsEnabled,
        ),
        pendingProps.className,
        archiveConfirmation && "flex-wrap",
      )}
    >
      <SelectionBar
        isSelected={isSelected}
        color={resolveTaskItemColor(automaticColor, manualColor)}
      />
      <RowConnector depth={indent.depth} leftPx={indent.connectorLeftPx} />
      <TaskStateIcon
        sessionState={sessionState}
        state={state}
        foregroundActivity={foregroundActivity}
        parkedOnBackgroundWork={parkedOnBackgroundWork}
        waitReason={waitReason}
        launchQueue={launchQueue}
        quotaWait={quotaWait}
        hasPendingClarification={hasPendingClarification}
        hasPendingPermission={hasPendingPermission}
        waitingOnCards={waitingOnCards}
        isPendingRemoval={isPendingRemoval}
        interrupted={interrupted}
        isOnLastWorkflowStep={isOnLastWorkflowStep}
        showBackgroundTooltip
      />
      <TaskItemContent
        title={title}
        flag={flag}
        autopilot={autopilot}
        priority={priority}
        taskId={taskId}
        workflowStepId={workflowStepId}
        isRemoteExecutor={isRemoteExecutor}
        remoteExecutorId={remoteExecutorId}
        remoteExecutorType={remoteExecutorType}
        remoteExecutorName={remoteExecutorName}
        primarySessionId={primarySessionId}
        isArchived={isArchived}
        isPinned={isPinned}
        repositoryPath={repositoryPath}
        prInfo={prInfo}
        queuedCount={queuedCount}
        wipQueue={wipQueue}
        launchQueue={launchQueue}
        issueInfo={issueInfo}
        agentErrorMessage={agentErrorMessage}
        hasUnreadMessages={hasUnreadMessages}
        comparisonUnavailable={comparisonUnavailable}
        resolvedTaskRow={resolvedTaskRow}
        relativeTime={relativeTime}
        diffStats={diffStats}
        menuOpen={effectiveMenuOpen}
        stepTrackSteps={stepTrackSteps}
        stepTrackLive={stepTrackLive}
      />
      <TaskItemActions
        archiveConfirmation={archiveConfirmation}
        resolvedTaskRow={resolvedTaskRow}
        diffStats={diffStats}
        menuOpen={menuOpen}
        effectiveMenuOpen={effectiveMenuOpen}
        relativeTime={relativeTime}
        taskId={taskId}
        prInfo={prInfo}
      />
      {!!subtaskCount && subtaskCount > 0 && !!onToggleSubtasks && (
        <SubtaskToggle
          taskId={taskId}
          count={subtaskCount}
          collapsed={!!subtasksCollapsed}
          onToggle={onToggleSubtasks}
        />
      )}
    </div>
  );
});

// Nested-subtask connector glyph. Renders nothing at the top level (depth 0).
function RowConnector({ depth, leftPx }: { depth: number; leftPx: number }) {
  if (depth === 0) return null;
  return (
    <span
      aria-hidden="true"
      style={{ left: leftPx }}
      className="absolute top-[10px] select-none text-[11px] text-muted-foreground/60"
    >
      ↳
    </span>
  );
}

function SelectionBar({
  isSelected,
  color,
}: {
  isSelected: boolean;
  color: (TaskMarkerPresentation | { token: TaskColor; className: string }) | null;
}) {
  if (!color) return null;

  return (
    <div
      data-testid="task-item-color-marker"
      data-color-token={color.token}
      className={cn(
        "absolute left-0 top-0 bottom-0 w-[3px] transition-opacity",
        color.token === "custom" ? undefined : color.className,
        isSelected ? "opacity-100" : "opacity-60",
      )}
      style={color.token === "custom" ? color.style : undefined}
    />
  );
}

function SubtaskToggle({
  taskId,
  count,
  collapsed,
  onToggle,
}: {
  taskId?: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      data-testid="sidebar-subtask-toggle"
      data-task-id={taskId}
      aria-label={collapsed ? t("task:expandSubtasks") : t("task:collapseSubtasks")}
      aria-expanded={!collapsed}
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      onKeyDown={(e) => e.stopPropagation()}
      className="relative z-20 self-center flex items-center gap-0.5 shrink-0 cursor-pointer text-[11px] text-muted-foreground/60 hover:text-foreground"
    >
      <IconChevronDown className={cn("h-3 w-3 transition-transform", collapsed && "-rotate-90")} />
      <span>{count}</span>
    </button>
  );
}
