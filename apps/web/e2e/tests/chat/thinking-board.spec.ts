import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures/test-base";
import { waitForAgentMessage } from "../../helpers/session";
import { SessionPage } from "../../pages/session-page";

const DRAWING = {
  board: "root",
  title: "How a message reaches the agent",
  nodes: [
    { id: "you", type: "person", title: "You type", show: "fix the login page" },
    { id: "kandev", type: "service", title: "Kandev keeps it", show: "saved in the task" },
    {
      id: "agent",
      type: "process",
      title: "The agent works",
      show: "opens login.ts",
      mood: "good",
    },
  ],
  edges: [
    { from: "you", to: "kandev", label: "your words" },
    { from: "kandev", to: "agent", label: "your words and the rules" },
  ],
};
const STEPS = [
  { board: "root", nodes: ["you"], say: "You say what you want." },
  { board: "root", nodes: ["agent"], say: "The agent gets it and starts." },
];
const call = (tool: string, args: object) =>
  `e2e:mcp:kandev-walkthroughs:${tool}(${JSON.stringify(args)})`;

async function ask(page: Page, text: string) {
  const input = page.getByTestId("thinking-board").getByRole("textbox");
  await input.fill(text);
  await input.press("Enter");
  await expect(input).toHaveValue("");
}

test.describe("Thinking board", () => {
  test("opens only by hand, the agent draws and walks on it, and it is kept", async ({
    testPage,
    apiClient,
    seedData,
  }) => {
    test.setTimeout(120_000);
    const problems: string[] = [];
    testPage.on("pageerror", (error) => problems.push(error.message));

    const task = await apiClient.createTaskWithAgent(
      seedData.workspaceId,
      "Thinking board",
      seedData.agentProfileId,
      {
        workflow_id: seedData.workflowId,
        workflow_step_id: seedData.startStepId,
        repository_ids: [seedData.repositoryId],
        description: `${call("draw_board_kandev", DRAWING)}\ne2e:message("Tried to draw.")`,
      },
    );
    if (!task.session_id) throw new Error("Missing task session");
    await waitForAgentMessage(apiClient, task.session_id, "Tried to draw.");
    await testPage.goto(`/t/${task.id}`);
    const session = new SessionPage(testPage);
    await session.waitForLoad();

    const board = testPage.getByTestId("thinking-board");
    const open = session.activeChat().getByTestId("thinking-board-button");
    const page = testPage.frameLocator('[data-testid="thinking-board"] iframe');
    // Only a card counts: the caption also shows the words that were typed.
    const drawn = page.locator(".n", { hasText: "Kandev keeps it" });
    await expect(open).toBeVisible();
    await expect(board).toHaveCount(0);

    await open.click();
    await expect(board).toBeVisible();
    await expect(drawn).toHaveCount(0);

    await ask(testPage, call("draw_board_kandev", DRAWING));
    await expect(drawn).toBeVisible();

    await ask(testPage, call("walk_board_kandev", { steps: STEPS }));
    await expect(page.locator("#say", { hasText: STEPS[0].say })).toBeVisible();

    // The person can take the board: drag it, zoom it, and the keyboard stays with Kandev.
    const card = async () => (await drawn.boundingBox())!;
    const before = await card();
    await testPage.mouse.move(400, 500);
    await testPage.mouse.down();
    await testPage.mouse.move(460, 530, { steps: 4 });
    await testPage.mouse.up();
    const dragged = await card();
    expect(dragged.x - before.x).toBeCloseTo(60, 0);
    expect(dragged.y - before.y).toBeCloseTo(30, 0);
    await testPage.keyboard.down("Control");
    await testPage.mouse.wheel(0, -40);
    await testPage.keyboard.up("Control");
    await expect.poll(async () => (await card()).width).toBeGreaterThan(before.width * 1.2);

    await testPage.keyboard.press("Escape");
    await expect(board).toHaveCount(0);
    await open.click();
    await expect(drawn).toBeVisible();
    expect(problems).toEqual([]);
  });
});
