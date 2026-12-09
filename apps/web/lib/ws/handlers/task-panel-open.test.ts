import { describe, expect, it, vi } from "vitest";
import type { StoreApi } from "zustand";
import type { AppState } from "@/lib/state/store";
import { openPanelFromAgent } from "@/lib/panel-open/open-panel";
import { scheduleAfterTyping } from "@/lib/panel-open/typing-hold";
import { useDockviewStore } from "@/lib/state/dockview-store";
import type { PanelOpenRequest } from "@/lib/types/panel-open";
import { registerTaskPanelOpenHandlers } from "./task-panel-open";

vi.mock("@/lib/panel-open/typing-hold", () => ({
  installTypingHold: vi.fn(),
  scheduleAfterTyping: vi.fn(),
}));

const PR_REQUEST: PanelOpenRequest = { task_id: "task-1", kind: "pr", pr_key: "o/r/7" };

function makeStore(activeTaskId: string): StoreApi<AppState> {
  const state = { tasks: { activeTaskId, activeSessionId: null } };
  return { getState: () => state as unknown as AppState } as StoreApi<AppState>;
}

describe("task.panel.open handler", () => {
  it.each([
    { name: "other task dropped", activeTaskId: "task-2", scheduled: 0 },
    { name: "active task scheduled", activeTaskId: "task-1", scheduled: 1 },
  ])("$name", ({ activeTaskId, scheduled }) => {
    vi.mocked(scheduleAfterTyping).mockClear();
    const handlers = registerTaskPanelOpenHandlers(makeStore(activeTaskId));
    handlers["task.panel.open"]?.({
      id: "m",
      type: "notification",
      action: "task.panel.open",
      payload: PR_REQUEST,
    });
    expect(scheduleAfterTyping).toHaveBeenCalledTimes(scheduled);
  });

  it("re-checks the active task at fire time", () => {
    const addPRPanel = vi.fn();
    useDockviewStore.setState({ addPRPanel });
    openPanelFromAgent(makeStore("task-2"), PR_REQUEST);
    expect(addPRPanel).not.toHaveBeenCalled();
    openPanelFromAgent(makeStore("task-1"), PR_REQUEST);
    expect(addPRPanel).toHaveBeenCalledWith("o/r/7");
  });
});
