"use client";

import { IconClockHour4, IconUser } from "@tabler/icons-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@kandev/ui/tooltip";
import { Fragment, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { useAppStore } from "@/components/state-provider";
import { isDebugUI } from "@/lib/config";
import type { SessionPollMode } from "@/lib/state/slices/session-runtime/types";
import { cn, formatRelativeTime } from "@/lib/utils";
import type { WipQueueStatus } from "@/lib/kanban/wip-queue";
import type { TaskStatusSummaryLaunchQueue } from "@/lib/types/task-status-summary";
import {
  SIDEBAR_TASK_ROW_DETAIL_KEYS,
  type SidebarTaskRowDetail,
} from "@/lib/state/slices/ui/sidebar-task-row-presentation";
import { DiffStatsMeta, formatDiffExact, hasDiffStats, type DiffStats } from "./task-item-trailing";

/** Debug-overlay-only poll-mode legend. Labels resolve through `t()` so the
 * pseudo-locale stays complete; the row itself is gated behind `isDebugUI()`. */
const POLL_MODE_CONFIG: Record<
  SessionPollMode,
  { letter: string; color: string; labelKey: string }
> = {
  fast: { letter: "F", color: "text-emerald-500", labelKey: "sidebar:pollModeFastLabel" },
  slow: { letter: "S", color: "text-yellow-500", labelKey: "sidebar:pollModeSlowLabel" },
  paused: {
    letter: "P",
    color: "text-muted-foreground/40",
    labelKey: "sidebar:pollModePausedLabel",
  },
};

/**
 * The repository a task belongs to. The one element of the stats row allowed to
 * shrink: a long `owner/repo` truncates rather than pushing the PR number and
 * badges out of the row, and `title` keeps the full name reachable on hover.
 */
function RepositoryLabel({ label }: { label?: string }) {
  if (!label) return null;
  return (
    <span
      data-testid="sidebar-task-repository"
      title={label}
      className="min-w-0 truncate text-muted-foreground/50"
    >
      {label}
    </span>
  );
}

/**
 * The mark of a card the person drives (autopilot off): a small grey person after
 * the time. Autopilot is the normal case and carries no mark.
 */
function ManualMark({ withSeparator }: { withSeparator: boolean }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex shrink-0 items-center gap-[3px] text-muted-foreground/50">
      {withSeparator && (
        <span aria-hidden="true" className="sidebar-meta-sep">
          ·
        </span>
      )}
      <IconUser
        data-testid="sidebar-task-manual-mark"
        role="img"
        aria-label={t("sidebar:manualMarkLabel")}
        className="h-[13px] w-[13px]"
      />
    </span>
  );
}

function buildDetailNodes({
  updatedAt,
  repositoryLabel,
  prInfo,
  hasRelativeTime,
  hasRepository,
  hasPullRequestNumber,
}: {
  updatedAt?: string;
  repositoryLabel?: string;
  prInfo?: { number: number; state: string; aggregateState?: string };
  hasRelativeTime: boolean;
  hasRepository: boolean;
  hasPullRequestNumber: boolean;
}): Record<SidebarTaskRowDetail, ReactNode> {
  return {
    relative_time:
      hasRelativeTime && updatedAt ? (
        <span
          data-testid="sidebar-task-time"
          data-time-value={updatedAt}
          className="shrink-0 text-muted-foreground/50"
        >
          {formatRelativeTime(updatedAt)}
        </span>
      ) : null,
    repository: hasRepository ? <RepositoryLabel label={repositoryLabel} /> : null,
    pull_request_number:
      hasPullRequestNumber && prInfo ? (
        <span className="shrink-0 text-muted-foreground/50">
          <span aria-hidden="true" className="sidebar-meta-sep">
            ·{" "}
          </span>
          #{prInfo.number}
        </span>
      ) : null,
  };
}

/** Queued prompts in words ("2 queued"); the full label stays on hover and for readers. */
export function QueuedPromptCount({ count }: { count?: number }) {
  const { t } = useTranslation();
  if (!count) return null;
  const label = t("sidebar:queuedPromptCount", { count });
  return (
    <span
      data-testid="sidebar-task-queued-count"
      aria-label={label}
      title={label}
      className="ml-auto shrink-0 whitespace-nowrap pl-3 text-muted-foreground"
    >
      <span aria-hidden="true">{t("sidebar:queuedPromptCountShort", { count })}</span>
    </span>
  );
}

function WipQueueIndicator({ wipQueue }: { wipQueue?: WipQueueStatus }) {
  const { t } = useTranslation();
  if (!wipQueue) return null;
  const label = t("sidebar:wipQueuePosition", {
    position: wipQueue.position,
    total: wipQueue.total,
    step: wipQueue.destinationTitle,
  });
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-testid="sidebar-task-wip-queue"
          tabIndex={0}
          aria-label={label}
          title={label}
          className="inline-flex shrink-0 items-center text-muted-foreground/60 outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <IconClockHour4 className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function LaunchQueueIndicator({
  launchQueue,
}: {
  launchQueue?: TaskStatusSummaryLaunchQueue | null;
}) {
  const { t } = useTranslation();
  if (!launchQueue) return null;
  const label = t("task:launchQueueIndicator");
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-testid="sidebar-task-launch-queue"
          tabIndex={0}
          aria-label={label}
          title={label}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
          className="inline-flex shrink-0 items-center gap-0.5 text-muted-foreground/70 outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <IconClockHour4 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t("task:launchQueueLabel")}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function PollModeIndicator({
  pollMode,
  config,
}: {
  pollMode: SessionPollMode | null;
  config: (typeof POLL_MODE_CONFIG)[SessionPollMode] | null;
}) {
  const { t } = useTranslation();
  if (!pollMode || !config) return null;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className={cn("font-mono text-[10px] font-semibold", config.color)}>
          {config.letter}
        </span>
      </TooltipTrigger>
      <TooltipContent side="right">
        {t("task:gitPollMode", { mode: pollMode, label: t(config.labelKey) })}
      </TooltipContent>
    </Tooltip>
  );
}

function hasStatsToRender({
  manual,
  hasRelativeTime,
  hasRepository,
  hasPullRequestNumber,
  pollMode,
  wipQueue,
  launchQueue,
  diffStats,
}: {
  manual: boolean;
  hasRelativeTime: boolean;
  hasRepository: boolean;
  hasPullRequestNumber: boolean;
  pollMode: SessionPollMode | null;
  wipQueue?: WipQueueStatus;
  launchQueue?: TaskStatusSummaryLaunchQueue | null;
  diffStats?: DiffStats;
}): boolean {
  return Boolean(
    manual ||
    hasRelativeTime ||
    hasRepository ||
    hasPullRequestNumber ||
    pollMode ||
    wipQueue ||
    launchQueue ||
    hasDiffStats(diffStats),
  );
}

/** The state in words, then the exact diff: "Checks failed · +3,937 −122". */
function rowHoverText(
  t: TFunction,
  state?: string,
  diffStats?: DiffStats,
  manual = false,
): string | undefined {
  let text = state;
  if (state && hasDiffStats(diffStats)) {
    text = t("sidebar:rowHoverWithDiff", { state, diff: formatDiffExact(diffStats) });
  }
  if (!manual) return text;
  return text ? t("sidebar:rowHoverManual", { text }) : t("sidebar:manualShort");
}

/**
 * The sidebar row's metadata line: relative last-update time, repository, PR number,
 * the PR state in words, WIP queue icon, (debug UI only) the session poll-mode
 * letter, and the git diff counts pushed to the right edge.
 */
export function TaskItemStatsRow({
  updatedAt,
  repositoryLabel,
  prInfo,
  primarySessionId,
  wipQueue,
  launchQueue,
  detailOrder = [...SIDEBAR_TASK_ROW_DETAIL_KEYS],
  showRelativeTime = true,
  showRepository = true,
  showPullRequestNumber = true,
  diffStats,
  changeRequest,
  hoverState,
  manual = false,
}: {
  updatedAt?: string;
  /** Repository the task belongs to; already resolved to a slug or name. */
  repositoryLabel?: string;
  prInfo?: { number: number; state: string; aggregateState?: string };
  primarySessionId?: string | null;
  wipQueue?: WipQueueStatus;
  launchQueue?: TaskStatusSummaryLaunchQueue | null;
  detailOrder?: SidebarTaskRowDetail[];
  showRelativeTime?: boolean;
  showRepository?: boolean;
  showPullRequestNumber?: boolean;
  /** Git diff counts; set only when the row's trailing setting is git changes. */
  diffStats?: DiffStats;
  /** The PR state in words, or the change-request icon when there is no PR. */
  changeRequest?: ReactNode;
  /** The PR state in words, shown with the exact diff on hover; the row itself shows no state words. */
  hoverState?: string;
  /** The person drives this card (autopilot is off): show the person mark. */
  manual?: boolean;
}) {
  const { t } = useTranslation();
  const pollMode = useAppStore((s) =>
    isDebugUI() && primarySessionId
      ? (s.sessionPollMode.bySessionId[primarySessionId] ?? null)
      : null,
  );

  const hasRelativeTime = showRelativeTime && !!updatedAt;
  const hasRepository = showRepository && !!repositoryLabel;
  const hasPullRequestNumber = showPullRequestNumber && !!prInfo;
  if (
    !hasStatsToRender({
      manual,
      hasRelativeTime,
      hasRepository,
      hasPullRequestNumber: hasPullRequestNumber || Boolean(changeRequest),
      pollMode,
      wipQueue,
      launchQueue,
      diffStats,
    })
  ) {
    return null;
  }

  const detailNodes = buildDetailNodes({
    updatedAt,
    repositoryLabel,
    prInfo,
    hasRelativeTime,
    hasRepository,
    hasPullRequestNumber,
  });

  const hoverText = rowHoverText(t, hoverState, diffStats, manual);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-testid="sidebar-task-meta"
          data-hover-text={hoverText}
          className="flex min-w-0 items-center gap-[6px] text-[12px]"
        >
          {manual && !hasRelativeTime && <ManualMark withSeparator={false} />}
          {detailOrder.map((detail) => (
            <Fragment key={detail}>
              {detailNodes[detail]}
              {manual && hasRelativeTime && detail === "relative_time" && (
                <ManualMark withSeparator />
              )}
            </Fragment>
          ))}
          {changeRequest}
          <WipQueueIndicator wipQueue={wipQueue} />
          <LaunchQueueIndicator launchQueue={launchQueue} />
          <PollModeIndicator
            pollMode={pollMode}
            config={pollMode ? POLL_MODE_CONFIG[pollMode] : null}
          />
          <DiffStatsMeta diffStats={diffStats} />
        </span>
      </TooltipTrigger>
      {hoverText && <TooltipContent side="right">{hoverText}</TooltipContent>}
    </Tooltip>
  );
}
