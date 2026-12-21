import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect } from "../../fixtures/test-base";
import { SessionPage } from "../../pages/session-page";

// The Todos tab groups todos by the spec file their prefix names when the
// task's description names a spec folder, and opens a file below its todos.
const SPEC = {
  "core.md": "# Artifacts: versions\n\nThe core of the spec.\n",
  "T1.md": [
    "# T1 — Two tables, one insert",
    "",
    "## Picture",
    "",
    "```mermaid",
    "sequenceDiagram",
    "  participant H as harvest",
    "  participant A as Artifact.append_version",
    "  participant DB as Postgres",
    "  H->>A: artifact, version",
    "  A->>DB: insert version",
    "  A-->>H: the version",
    "```",
    "",
  ].join("\n"),
  "T2.md": "# T2 — Versions on the API and CLI\n\n## Goal\n\nRead any version by number.\n",
  "human.md": "# Not a task file\n",
};

const TODOS = [
  { content: "Core: Facts checked against the code", status: "completed" },
  { content: "T1: Migration with ids kept", status: "completed" },
  { content: "T2: Restore and label by number", status: "in_progress" },
  { content: "T2: CLI --version on show", status: "pending" },
  { content: "Write the PR body", status: "pending" },
];

test("the Todos tab follows the spec folder named in the task description", async ({
  testPage: page,
  apiClient,
  seedData,
}) => {
  test.setTimeout(120_000);
  const folder = mkdtempSync(join(tmpdir(), "kandev-spec-"));
  for (const [name, content] of Object.entries(SPEC)) writeFileSync(join(folder, name), content);
  const settings = await apiClient.rawRequest("PATCH", "/api/v1/user/settings", {
    show_todo_list_panel: true,
  });
  expect(settings.ok).toBe(true);
  const task = await apiClient.createTaskWithAgent(
    seedData.workspaceId,
    "Todos follow the spec",
    seedData.agentProfileId,
    {
      description: `e2e:plan(${JSON.stringify(TODOS)})\ne2e:message("Checklist ready")\nSpec: ${folder}`,
      workflow_id: seedData.workflowId,
      workflow_step_id: seedData.startStepId,
      repository_ids: [seedData.repositoryId],
    },
  );
  await expect
    .poll(async () => (await apiClient.listTaskSessions(task.id)).sessions[0]?.state ?? "", {
      timeout: 45_000,
    })
    .toMatch(/COMPLETED|WAITING_FOR_INPUT/);

  await page.goto(`/t/${task.id}`);
  await new SessionPage(page).waitForLoad();
  await page.locator(".dv-tab", { hasText: "Todos" }).click();
  // Maximize the Todos panel so the file pane is wide enough to show the diagram at size.
  await page
    .locator(".dv-groupview", { has: page.locator(".dv-tab", { hasText: "Todos" }) })
    .getByTestId("dockview-maximize-btn")
    .first()
    .click();
  const panel = page.getByTestId("todos-panel");
  await expect(panel.getByTestId(/^todos-spec-group-/)).toHaveCount(4);
  await expect(panel.getByTestId("todos-spec-group-t2")).toContainText(
    "Restore and label by number",
  );
  await expect(panel.getByText("T2: Restore", { exact: false })).toHaveCount(0);

  // Opening Task 1 draws its mermaid diagram below its todos.
  await panel.getByRole("button", { name: "Open T1.md" }).click();
  const file = panel.getByTestId("todos-spec-file");
  await expect(file).toContainText("T1.md");
  // The diagram must really draw: a tall svg holding the participant labels.
  const diagram = file.locator(".mermaid-block svg").first();
  await expect(diagram).toContainText("Artifact.append_version", { timeout: 20_000 });
  await expect(diagram).toContainText("Postgres");
  await expect
    .poll(async () => (await diagram.boundingBox())?.height ?? 0, { timeout: 20_000 })
    .toBeGreaterThanOrEqual(120);
  await expect(panel.getByTestId("todos-spec-group-t2")).not.toContainText("Restore");

  // Dragging the handle up grows the file pane.
  const handle = panel.getByTestId("todos-spec-split-handle");
  await expect(handle).toHaveAttribute("aria-valuenow", "50");
  const box = await handle.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2, box!.y - 120, { steps: 5 });
  await page.mouse.up();
  expect(Number(await handle.getAttribute("aria-valuenow"))).toBeGreaterThan(55);

  await panel.getByRole("button", { name: "Close the file" }).click();
  await expect(file).toHaveCount(0);
  await expect(panel.getByTestId("todos-spec-group-t2")).toContainText("Restore");
});
