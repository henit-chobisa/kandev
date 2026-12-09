import { act, cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveAgentStatusConfig, RunningElapsed } from "./agent-status";

describe("resolveAgentStatusConfig", () => {
  it("keeps the status spinner after the foreground settles while background work remains", () => {
    expect(resolveAgentStatusConfig("WAITING_FOR_INPUT", true)).toMatchObject({
      labelKey: "task:backgroundWorkIsRunning",
      icon: "spinner",
    });
  });

  it("does not invent background work for an ordinary settled session", () => {
    expect(resolveAgentStatusConfig("WAITING_FOR_INPUT", false)).toMatchObject({ icon: null });
  });

  it("keeps foreground running on the established status", () => {
    expect(resolveAgentStatusConfig("RUNNING", true)).toMatchObject({
      labelKey: "task:agentIsRunning",
      icon: "spinner",
    });
  });

  it("reads background when a RUNNING foreground turn has yielded to background work", () => {
    expect(resolveAgentStatusConfig("RUNNING", true, true)).toMatchObject({
      labelKey: "task:backgroundWorkIsRunning",
      icon: "spinner",
    });
  });

  it("keeps the generating label for a RUNNING turn without background work", () => {
    expect(resolveAgentStatusConfig("RUNNING", true, false)).toMatchObject({
      labelKey: "task:agentIsRunning",
    });
  });
});

describe("RunningElapsed", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("ticks the elapsed time in the leaf from the turn start", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:05Z"));
    render(createElement(RunningElapsed, { startedAt: "2026-01-01T00:00:00Z" }));
    expect(screen.getByText("5s")).toBeTruthy();
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByText("8s")).toBeTruthy();
  });
});
