import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// The Todos tab groups todos by spec file when the task's description names a
// spec folder, and opens a file below its todos on click.
const mockAppState = vi.hoisted(() => ({
  tasks: { activeSessionId: "session-1", activeTaskId: "task-1" },
  sessionTodos: {
    bySessionId: {} as Record<string, Array<{ description: string; status: string }>>,
  },
}));
const mockSpec = vi.hoisted(() => ({
  value: { folder: "", files: [] as Array<{ name: string; content: string }> },
}));

vi.mock("@/hooks/domains/session/use-session-messages", () => ({
  useSessionMessages: () => ({ messages: [] }),
}));
vi.mock("@/hooks/domains/task/use-task-spec-files", () => ({
  useTaskSpecFiles: () => mockSpec.value,
}));
vi.mock("@/components/state-provider", () => ({
  useAppStore: (selector: (state: Record<string, unknown>) => unknown) => selector(mockAppState),
  useAppStoreApi: () => ({ getState: () => mockAppState }),
}));

import { TodosContent } from "./todos-panel-content";

afterEach(cleanup);

const SPEC_FILES = [
  { name: "core.md", content: "# Artifacts: versions\n\nThe core." },
  { name: "T1.md", content: "# T1 — Two tables, one insert\n\nTask one." },
  { name: "T2.md", content: "# T2 — `Versions` on the API\n\n## Goal\n\nRead any version." },
];
const TODOS = [
  { description: "Core: Facts checked", status: "completed" },
  { description: "T2: Restore by number", status: "in_progress" },
  { description: "T1: Migration", status: "completed" },
  { description: "Write the PR body", status: "pending" },
  { description: "T2: CLI --version", status: "pending" },
];
const OPEN_T2 = "Open T2.md";

function setup(files: typeof SPEC_FILES) {
  mockAppState.sessionTodos.bySessionId = { "session-1": TODOS };
  mockSpec.value = { folder: files.length ? "/home/me/spec" : "", files };
  render(<TodosContent />);
}

function groupRows(key: string) {
  const group = screen.getByTestId(`todos-spec-group-${key}`);
  return within(group)
    .queryAllByTestId("todos-spec-row-text")
    .map((node) => node.textContent);
}

describe("Todos tab follows the spec", () => {
  const cases: Array<{ name: string; run: () => void }> = [
    {
      name: "a task with no spec folder keeps the flat list, prefixes shown",
      run: () => {
        setup([]);
        expect(screen.queryByTestId("todos-spec-group-core")).toBeNull();
        expect(screen.getByText("T2: Restore by number")).toBeTruthy();
        expect(screen.getByText("2/5 completed")).toBeTruthy();
      },
    },
    {
      name: "todos group by file in spec order, prefix hidden, untagged last",
      run: () => {
        setup(SPEC_FILES);
        const keys = screen
          .getAllByTestId(/^todos-spec-group-/)
          .map((node) => node.dataset.testid?.replace("todos-spec-group-", ""));
        expect(keys).toEqual(["core", "t1", "t2", "other"]);
        expect(groupRows("t2")).toEqual(["Restore by number", "CLI --version"]);
        expect(groupRows("other")).toEqual(["Write the PR body"]);
        const t2 = screen.getByRole("button", { name: OPEN_T2 });
        expect(t2.textContent).toContain("Task 2");
        expect(t2.textContent).toContain("Versions on the API");
        expect(t2.textContent).toContain("0/2");
        expect(screen.getByText("2/5 completed")).toBeTruthy();
      },
    },
    {
      name: "opening a group shows its file below and collapses the other groups",
      run: () => {
        setup(SPEC_FILES);
        fireEvent.click(screen.getByRole("button", { name: OPEN_T2 }));
        const pane = screen.getByTestId("todos-spec-file");
        expect(within(pane).getByText("spec/T2.md")).toBeTruthy();
        expect(within(pane).getByRole("heading", { name: "Goal" })).toBeTruthy();
        expect(groupRows("t2")).toEqual(["Restore by number", "CLI --version"]);
        expect(groupRows("core")).toEqual([]);
        expect(groupRows("other")).toEqual([]);
      },
    },
    {
      name: "clicking the group again or the close button restores the full list",
      run: () => {
        setup(SPEC_FILES);
        const t2 = screen.getByRole("button", { name: OPEN_T2 });
        fireEvent.click(t2);
        fireEvent.click(t2);
        expect(screen.queryByTestId("todos-spec-file")).toBeNull();
        fireEvent.click(t2);
        fireEvent.click(screen.getByRole("button", { name: "Close the file" }));
        expect(screen.queryByTestId("todos-spec-file")).toBeNull();
        expect(groupRows("core")).toEqual(["Facts checked"]);
      },
    },
    {
      name: "arrow keys move the split 5% and stop at 15% and 85%",
      run: () => {
        setup(SPEC_FILES);
        fireEvent.click(screen.getByRole("button", { name: OPEN_T2 }));
        const handle = screen.getByRole("separator", { name: /Resize the file pane/ });
        fireEvent.keyDown(handle, { key: "ArrowUp" });
        expect(handle.getAttribute("aria-valuenow")).toBe("55");
        for (let i = 0; i < 10; i += 1) fireEvent.keyDown(handle, { key: "ArrowUp" });
        expect(handle.getAttribute("aria-valuenow")).toBe("85");
        for (let i = 0; i < 20; i += 1) fireEvent.keyDown(handle, { key: "ArrowDown" });
        expect(handle.getAttribute("aria-valuenow")).toBe("15");
      },
    },
  ];
  it.each(cases)("$name", ({ run }) => run());
});
