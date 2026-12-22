import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { StateProvider } from "@/components/state-provider";
import { TaskItem } from "./task-item";
import { TooltipProvider } from "@kandev/ui/tooltip";

afterEach(() => cleanup());

function renderTaskItem(props: Partial<ComponentProps<typeof TaskItem>> = {}) {
  return render(
    <StateProvider initialState={{}}>
      <TooltipProvider>
        <TaskItem title="Card row" state="REVIEW" {...props} />
      </TooltipProvider>
    </StateProvider>,
  );
}

describe("TaskItem card row, meta diff stats and step track", () => {
  const STEPS = [
    { id: "brief", title: "Brief" },
    { id: "build", title: "Build" },
    { id: "review", title: "Review" },
  ];

  it.each([
    [true, ["bg-card", "border-border"]],
    [false, ["border-transparent"]],
  ])("selected=%s row wears %j", (isSelected, classes) => {
    renderTaskItem({ isSelected });
    const row = screen.getByTestId("sidebar-task-item");
    for (const name of classes) expect(row.className.split(/\s+/)).toContain(name);
    expect(row.className).not.toContain("bg-primary/15");
  });

  it("puts the diff counts on the meta line, pushed right", () => {
    renderTaskItem({ diffStats: { additions: 12281, deletions: 3 } });
    const stats = screen.getByTestId("sidebar-task-diff-stats");
    expect(stats.className).toContain("ml-auto");
    expect(stats.className).toContain("tabular-nums");
    expect(stats.querySelector(".text-\\[\\#2f7a3d\\]")?.textContent).toBe("+12,281");
    expect(stats.querySelector(".text-\\[\\#c2413a\\]")?.textContent).toBe("−3");
    expect(screen.getByTestId("sidebar-task-actions-overlay")).toBeTruthy();
  });

  it.each([
    ["IN_PROGRESS", "RUNNING", false, true, true],
    ["REVIEW", "WAITING_FOR_INPUT", false, true, false],
    ["REVIEW", "WAITING_FOR_INPUT", true, false, false],
    ["COMPLETED", "COMPLETED", false, false, false],
    ["CANCELLED", "CANCELLED", false, false, false],
  ] as const)(
    "state %s / session %s / last step %s shows the step track: %s, pulsing: %s",
    (state, sessionState, isOnLastWorkflowStep, shown, pulsing) => {
      renderTaskItem({
        state,
        sessionState,
        isOnLastWorkflowStep,
        workflowStepId: "build",
        workflowSteps: STEPS,
      });
      expect(screen.queryByTestId("sidebar-task-step-track") !== null).toBe(shown);
      expect(document.querySelector(".step-track-current") !== null).toBe(pulsing);
    },
  );
});
