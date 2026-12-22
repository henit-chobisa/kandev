import { useTranslation } from "react-i18next";
import { TaskMenuButton } from "./task-item-menu-button";
import { TaskItemChangeRequestStatus } from "./task-item-change-request-status";
import type { SidebarTaskRowTrailing } from "@/lib/state/slices/ui/sidebar-task-row-presentation";
import { formatRelativeTime, formatSidebarElapsedTime } from "@/lib/i18n/formats";
import { cn } from "@/lib/utils";

export type DiffStats = { additions: number; deletions: number };

/** Meta-line counts read like "+12,281 −648": grouped digits, a true minus. */
function formatDiffCount(n: number): string {
  return n.toLocaleString("en-US");
}

export function hasDiffStats(diffStats?: DiffStats): diffStats is DiffStats {
  return Boolean(diffStats?.additions || diffStats?.deletions);
}

function DiffStatsRight({ diffStats, menuOpen }: { diffStats: DiffStats; menuOpen: boolean }) {
  return (
    <div
      data-testid="sidebar-task-diff-stats"
      className={cn(
        "mobile-task-diff-stats shrink-0 self-center font-mono text-[11px] transition-opacity duration-100",
        menuOpen
          ? "opacity-0"
          : "[@media(hover:hover)]:group-hover:opacity-0 group-focus-within/actions:opacity-0",
      )}
    >
      {diffStats.additions > 0 && <span className="text-emerald-500">+{diffStats.additions}</span>}
      {diffStats.additions > 0 && diffStats.deletions > 0 && " "}
      {diffStats.deletions > 0 && <span className="text-rose-500">-{diffStats.deletions}</span>}
    </div>
  );
}

/** One muted total for the meta line: "262 lines", "4.1k lines" from 1000 up. */
export function formatDiffTotal(diffStats: DiffStats): { value: string; count: number } {
  const count = diffStats.additions + diffStats.deletions;
  const value = count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count);
  return { value, count };
}

/** The exact counts for the hover text: "+3,937 −122". */
export function formatDiffExact(diffStats: DiffStats): string {
  return `+${formatDiffCount(diffStats.additions)} −${formatDiffCount(diffStats.deletions)}`;
}

/** The changed-line total on the row's meta line, after the PR number. */
export function DiffStatsMeta({ diffStats }: { diffStats?: DiffStats }) {
  const { t } = useTranslation();
  if (!hasDiffStats(diffStats)) return null;
  const { value, count } = formatDiffTotal(diffStats);
  return (
    <span data-testid="sidebar-task-diff-stats" className="shrink-0 text-muted-foreground/50">
      <span aria-hidden="true" className="sidebar-meta-sep">
        ·{" "}
      </span>
      {t("sidebar:diffLinesTotal", { count, value })}
    </span>
  );
}

/**
 * With the diff counts on the meta line, the menu floats over the row's right
 * edge so the title keeps the full row width. Without counts it also shows on
 * row focus, like the trailing slot it replaces.
 */
function MetaActionsOverlay({
  menuOpen,
  effectiveMenuOpen,
  rowFocus,
}: {
  menuOpen: boolean;
  effectiveMenuOpen: boolean;
  rowFocus: boolean;
}) {
  return (
    <div
      data-testid="sidebar-task-actions-overlay"
      className="mobile-task-actions-overlay absolute right-1.5 top-[22px] z-10 flex items-center"
    >
      <TaskMenuButton
        visible={effectiveMenuOpen}
        expanded={menuOpen}
        rowFocus={rowFocus}
        alwaysVisibleOnTouch
      />
    </div>
  );
}

/** The compact elapsed time, swapped for the menu on hover, focus or open. */
function RelativeTimeTrailing({
  relativeTime,
  compactRelativeTime,
  accessibleRelativeTime,
  menuOpen,
  effectiveMenuOpen,
}: {
  relativeTime?: string;
  compactRelativeTime: string;
  accessibleRelativeTime: string;
  menuOpen: boolean;
  effectiveMenuOpen: boolean;
}) {
  return (
    <div className="group/actions relative flex w-11 shrink-0 items-center self-center [@media(min-width:640px)_and_(pointer:fine)]:w-fit [@media(min-width:640px)_and_(pointer:fine)]:min-w-6 [@media(min-width:640px)_and_(pointer:fine)]:justify-end [@media(min-width:640px)_and_(pointer:coarse)]:w-auto [@media(min-width:640px)_and_(pointer:coarse)]:min-w-11 [@media(min-width:640px)_and_(pointer:coarse)]:justify-end [@media(max-width:639px)]:w-auto [@media(max-width:639px)]:min-w-11">
      <span
        data-testid="sidebar-task-trailing-time"
        data-time-value={relativeTime}
        title={accessibleRelativeTime}
        className={cn(
          "flex w-11 shrink-0 justify-end text-right text-[11px] text-muted-foreground/50 tabular-nums whitespace-nowrap transition-opacity duration-100",
          "[@media(min-width:640px)_and_(pointer:fine)]:w-auto",
          "[@media(min-width:640px)_and_(pointer:coarse)]:w-auto",
          "[@media(min-width:640px)_and_(pointer:coarse)]:min-w-11",
          "[@media(max-width:639px)]:w-auto",
          "[@media(max-width:639px)]:min-w-11",
          effectiveMenuOpen && "opacity-0",
          !effectiveMenuOpen &&
            "[@media(hover:hover)]:group-hover:opacity-0 group-focus-within/actions:opacity-0",
        )}
      >
        <span aria-hidden="true">{compactRelativeTime}</span>
        <span className="sr-only">{accessibleRelativeTime}</span>
      </span>
      <div className="mobile-task-actions-slot absolute inset-0 flex items-center justify-end">
        <TaskMenuButton visible={effectiveMenuOpen} expanded={menuOpen} alwaysVisibleOnTouch />
      </div>
    </div>
  );
}

export function TaskItemTrailing({
  trailing,
  diffStats,
  menuOpen,
  effectiveMenuOpen,
  relativeTime,
  taskId,
  prInfo,
  diffStatsInMeta = false,
}: {
  trailing: SidebarTaskRowTrailing;
  diffStats?: DiffStats;
  menuOpen: boolean;
  effectiveMenuOpen: boolean;
  relativeTime?: string;
  taskId?: string;
  prInfo?: { number: number; state: string; aggregateState?: string };
  /**
   * The meta line already shows the diff counts. The menu then floats over
   * the row's right edge so the title keeps the full row width.
   */
  diffStatsInMeta?: boolean;
}) {
  const compactRelativeTime = formatSidebarElapsedTime(relativeTime ?? "");
  const accessibleRelativeTime = formatRelativeTime(relativeTime ?? "");

  if (trailing === "git_changes" && diffStatsInMeta) {
    return (
      <MetaActionsOverlay
        menuOpen={menuOpen}
        effectiveMenuOpen={effectiveMenuOpen}
        rowFocus={!hasDiffStats(diffStats)}
      />
    );
  }

  if (trailing === "git_changes" && hasDiffStats(diffStats)) {
    return (
      <div className="mobile-task-actions-with-stats group/actions relative flex shrink-0 items-center self-center">
        <DiffStatsRight diffStats={diffStats} menuOpen={effectiveMenuOpen} />
        <div className="mobile-task-actions-slot absolute inset-0 flex items-center justify-end">
          <TaskMenuButton visible={effectiveMenuOpen} expanded={menuOpen} alwaysVisibleOnTouch />
        </div>
      </div>
    );
  }

  if (trailing === "relative_time" && compactRelativeTime) {
    return (
      <RelativeTimeTrailing
        relativeTime={relativeTime}
        compactRelativeTime={compactRelativeTime}
        accessibleRelativeTime={accessibleRelativeTime}
        menuOpen={menuOpen}
        effectiveMenuOpen={effectiveMenuOpen}
      />
    );
  }

  if (trailing === "change_request_status" && (taskId || prInfo)) {
    return (
      <div
        data-testid="sidebar-task-change-request-actions"
        className="group/actions relative flex shrink-0 items-center gap-0 self-center [@media(hover:hover)]:group-hover:gap-1 group-focus-within:gap-1 [@media(max-width:639px)]:gap-1"
      >
        <TaskItemChangeRequestStatus taskId={taskId} prInfo={prInfo} />
        <div
          data-testid="sidebar-task-change-request-menu-slot"
          className={cn(
            "mobile-task-actions-slot flex w-0 min-w-0 shrink-0 items-center justify-end overflow-x-hidden transition-[width] duration-100",
            effectiveMenuOpen && "w-6",
            "[@media(hover:hover)]:group-hover:w-6 group-focus-within:w-6",
            "[@media(max-width:639px)]:w-auto",
            "[@media(hover:none)]:w-11",
          )}
        >
          <TaskMenuButton
            visible={effectiveMenuOpen}
            expanded={menuOpen}
            rowFocus
            alwaysVisibleOnTouch
          />
        </div>
      </div>
    );
  }

  return (
    <TaskMenuButton visible={effectiveMenuOpen} expanded={menuOpen} rowFocus alwaysVisibleOnTouch />
  );
}
