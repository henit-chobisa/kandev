import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TaskItemStepTrack,
  buildStepTrack,
  resolveStepTimeSource,
  type StepTrackState,
} from "./task-item-step-track";

const SESSION_STARTED_AT = new Date(Date.now() - 16 * 60 * 1000).toISOString();

vi.mock("@/components/state-provider", () => ({
  useAppStore: (selector: (state: unknown) => unknown) =>
    selector({
      taskSessions: {
        items: {
          "s-known": { started_at: SESSION_STARTED_AT },
          "s-unknown": { started_at: "" },
        },
      },
    }),
}));

afterEach(() => cleanup());

const STEPS = [
  { id: "brief", title: "Brief" },
  { id: "spec", title: "Spec" },
  { id: "build", title: "Build" },
  { id: "review", title: "Review" },
];

describe("buildStepTrack", () => {
  it.each<[string, string | null, StepTrackState[]]>([
    ["first step", "brief", ["current", "later", "later", "later"]],
    ["middle step", "build", ["done", "done", "current", "later"]],
    ["last step", "review", ["done", "done", "done", "current"]],
    ["unknown step", "gone", []],
    ["no step", null, []],
  ])("%s", (_name, currentStepId, expected) => {
    expect(buildStepTrack(STEPS, currentStepId).map((bar) => bar.state)).toEqual(expected);
  });

  it("returns no bars without steps", () => {
    expect(buildStepTrack(undefined, "build")).toEqual([]);
  });
});

describe("resolveStepTimeSource", () => {
  const entered = "2026-12-09T10:00:00Z";
  const started = "2026-12-09T09:00:00Z";
  it.each([
    ["step entry wins", { stepEnteredAt: entered, sessionStartedAt: started }, "step_entered"],
    ["session start is the fallback", { sessionStartedAt: started }, "session_started"],
    ["empty session start is missing", { sessionStartedAt: "" }, null],
    ["bad timestamp is missing", { stepEnteredAt: "nope", sessionStartedAt: null }, null],
  ] as const)("%s", (_name, input, expected) => {
    expect(resolveStepTimeSource(input)?.source ?? null).toBe(expected);
  });
});

describe("TaskItemStepTrack", () => {
  it.each([
    ["s-known", "Build · 16m", "session_started"],
    ["s-unknown", "Build", "none"],
  ])("labels session %s as %s", (sessionId, label, source) => {
    render(<TaskItemStepTrack steps={STEPS} currentStepId="build" primarySessionId={sessionId} />);
    const text = screen.getByTestId("sidebar-task-step-label");
    expect(text.textContent).toBe(label);
    expect(text.getAttribute("data-time-source")).toBe(source);
    const bars = screen.getByTestId("sidebar-task-step-track").querySelectorAll("[title]");
    expect(Array.from(bars, (bar) => bar.getAttribute("title"))).toEqual(STEPS.map((s) => s.title));
  });
});
