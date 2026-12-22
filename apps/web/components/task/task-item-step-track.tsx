"use client";

import type { ReactNode } from "react";
import { useAppStore } from "@/components/state-provider";
import { useNow } from "@/hooks/use-now";
import { formatSidebarElapsedTime } from "@/lib/i18n/formats";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import type { SidebarPRBar } from "./task-item-pr-state";

export type StepTrackStep = { id: string; title: string };
export type StepTrackState = "done" | "current" | "later";
export type StepTrackBar = { id: string; title: string; state: StepTrackState };

/**
 * One bar per workflow step, in order: steps before the current one are done,
 * the current one is current, the rest are later. Returns no bars when the
 * current step is not in the list, so a stale step id draws nothing.
 */
export function buildStepTrack(
  steps: readonly StepTrackStep[] | undefined,
  currentStepId: string | null | undefined,
): StepTrackBar[] {
  if (!steps?.length || !currentStepId) return [];
  const currentIndex = steps.findIndex((step) => step.id === currentStepId);
  if (currentIndex < 0) return [];
  return steps.map((step, index) => ({
    id: step.id,
    title: step.title,
    state: stepState(index, currentIndex),
  }));
}

function stepState(index: number, currentIndex: number): StepTrackBar["state"] {
  if (index < currentIndex) return "done";
  if (index === currentIndex) return "current";
  return "later";
}

export type StepTimeSource = { source: "step_entered" | "session_started"; at: string } | null;

/**
 * Where "time in step" starts. A step-entered timestamp wins when the data has
 * one; the primary session's start is the fallback. Empty or unparseable
 * values count as missing, and with neither the row shows the step name only.
 */
export function resolveStepTimeSource({
  stepEnteredAt,
  sessionStartedAt,
}: {
  stepEnteredAt?: string | null;
  sessionStartedAt?: string | null;
}): StepTimeSource {
  if (isValidTimestamp(stepEnteredAt)) return { source: "step_entered", at: stepEnteredAt };
  if (isValidTimestamp(sessionStartedAt))
    return { source: "session_started", at: sessionStartedAt };
  return null;
}

function isValidTimestamp(value: string | null | undefined): value is string {
  return !!value && !Number.isNaN(new Date(value).getTime());
}

const BAR_CLASS: Record<StepTrackState, string> = {
  done: "bg-[#c9c5bd]",
  current: "bg-[#e6bfa2]",
  later: "bg-[#e2e0dc]",
};

/** The PR state's colour for the current segment (the whole bar when merged). */
const PR_BAR_CLASS: Record<SidebarPRBar, string> = {
  failed: "bg-[#C2410C]",
  running: "bg-[#9A958C]",
  merged: "bg-[#7C4DCC]",
};

/** A merged card shows every step as reached; with no steps it is one segment. */
function mergedBars(steps: readonly StepTrackStep[] | undefined): StepTrackBar[] {
  const list = steps?.length ? steps : [{ id: "merged", title: "" }];
  return list.map((step) => ({ id: step.id, title: step.title, state: "current" as const }));
}

function barClass(state: StepTrackState, prBar: SidebarPRBar | null): string {
  if (prBar === "merged" || (prBar && state === "current")) return PR_BAR_CLASS[prBar];
  return BAR_CLASS[state];
}

function StepTrackTime({ at }: { at: string }) {
  const now = useNow(30_000);
  const label = formatSidebarElapsedTime(at, now);
  if (!label) return null;
  return <> · {label}</>;
}

/**
 * The sidebar row's third line: a bar per workflow step, then the current
 * step's name and how long it has run. Reads only data the sidebar already
 * holds (steps by workflow, the session in the store); it never fetches.
 */
export function TaskItemStepTrack({
  steps,
  currentStepId,
  primarySessionId,
  live = false,
  prBar = null,
}: {
  steps?: readonly StepTrackStep[];
  currentStepId?: string | null;
  primarySessionId?: string | null;
  /** True while the agent runs: the current bar pulses. */
  live?: boolean;
  /** The PR state: recolours the current segment, or fills the whole bar when merged. */
  prBar?: SidebarPRBar | null;
}) {
  const { t } = useTranslation();
  const sessionStartedAt = useAppStore((s) =>
    primarySessionId ? (s.taskSessions.items[primarySessionId]?.started_at ?? null) : null,
  );
  const merged = prBar === "merged";
  const bars = merged ? mergedBars(steps) : buildStepTrack(steps, currentStepId);
  const current = bars.find((bar) => bar.state === "current");
  if (!current && !merged) return null;
  const time = merged ? null : resolveStepTimeSource({ sessionStartedAt });

  return (
    <span data-testid="sidebar-task-step-track" className="flex min-w-0 items-center gap-1.5">
      {/* The bars give way first (down to 4px each); the step name ellipsizes only past the line. */}
      <span
        className="flex min-w-0 max-w-[140px] shrink-[100] items-center gap-[3px] overflow-hidden"
        aria-hidden="true"
      >
        {bars.map((bar) => (
          <span
            key={bar.id}
            title={bar.title}
            data-step-state={bar.state}
            className={cn(
              "h-1 w-[22px] min-w-[4px] shrink rounded-[2px]",
              barClass(bar.state, prBar),
              live && !merged && bar.state === "current" && "step-track-current",
            )}
          />
        ))}
      </span>
      <span
        data-testid="sidebar-task-step-label"
        data-time-source={time?.source ?? "none"}
        className="min-w-0 max-w-full shrink-0 truncate whitespace-nowrap text-[12px] text-muted-foreground"
      >
        {merged ? t("github:merged") : current?.title}
        {time && <StepTrackTime at={time.at} />}
      </span>
    </span>
  );
}

/** The step track: a merged PR fills it for every step, otherwise only an active card shows one. */
export function stepTrackFor({
  prBar,
  steps,
  allSteps,
  currentStepId,
  primarySessionId,
  live,
}: {
  prBar: SidebarPRBar | null;
  steps?: StepTrackStep[];
  allSteps?: StepTrackStep[];
  currentStepId?: string | null;
  primarySessionId?: string | null;
  live?: boolean;
}): ReactNode {
  const trackSteps = prBar === "merged" ? (allSteps ?? []) : steps;
  if (!trackSteps) return null;
  return (
    <TaskItemStepTrack
      steps={trackSteps}
      prBar={prBar}
      currentStepId={currentStepId}
      primarySessionId={primarySessionId}
      live={live}
    />
  );
}
