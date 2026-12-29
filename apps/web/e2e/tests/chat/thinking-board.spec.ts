import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { test, expect } from "../../fixtures/test-base";
import { waitForAgentMessage } from "../../helpers/session";
import { SessionPage } from "../../pages/session-page";

const DRAWING = {
  board: "root",
  title: "How a message reaches the agent",
  nodes: [
    {
      id: "you",
      type: "person",
      title: "You type",
      show: "fix the login page",
    },
    {
      id: "kandev",
      type: "service",
      title: "Kandev keeps it",
      show: "saved in the task",
    },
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
/** The things people ask about in the chat, as cards. */
const THINGS = {
  board: "root",
  title: "Where the work is",
  replace: true,
  nodes: [
    { id: "now", type: "task", task: "current" },
    { id: "gone", type: "task", task: "no-such-task", title: "An old task" },
    {
      id: "pr",
      type: "link",
      title: "The design",
      url: "https://example.com/design",
    },
    {
      id: "ways",
      type: "table",
      title: "Two ways",
      head: ["Way", "Cost", "Risk"],
      cells: [
        ["Keep the old login", "nothing", "people stay locked out"],
        ["New login page", "two days", "low"],
      ],
    },
    {
      id: "steps",
      type: "list",
      title: "What is done",
      rows: ["[x] The page", "[ ] The error text", "Tell the team"],
    },
    {
      id: "change",
      type: "diff",
      title: "The fix",
      code: "function login() {\n-  return old();\n+  return signIn(user);\n }",
    },
    { id: "shot", type: "picture", title: "The new page", file: "login.html" },
    { id: "lost", type: "picture", title: "The old page", file: "missing.png" },
  ],
  edges: [{ from: "now", to: "steps", label: "holds" }],
};
const LOGIN_PAGE = `<body style="margin:0;display:grid;place-items:center;height:100vh;background:#e8eefc;font:600 64px sans-serif"><button style="font:inherit;padding:24px 60px;border-radius:20px;border:0;background:#2f5bea;color:#fff">Log in</button></body>`;
const QUESTION = {
  questions: [
    {
      id: "way",
      title: "Way",
      prompt: "Which way do we take?",
      options: [
        { label: "Keep it", description: "Nothing changes" },
        { label: "New page", description: "Two days" },
      ],
    },
  ],
};
const LONG_ANSWER = `The new page is the better way. ${"It costs two days and people can log in again. ".repeat(6)}\n\n## The part below the caption`;
const STEPS = [
  { board: "root", say: "This is how a wish becomes work, in three boxes." },
  { board: "root", nodes: ["you"], say: "You say what you want." },
  { board: "root", nodes: ["kandev"], say: "Kandev keeps it." },
  { board: "root", nodes: ["agent"], say: "The agent gets it and starts." },
];
const call = (tool: string, args: object, server = "kandev-walkthroughs") =>
  `e2e:mcp:${server}:${tool}(${JSON.stringify(args)})`;

async function ask(page: Page, text: string) {
  const input = page
    .getByTestId("thinking-board")
    .getByRole("textbox", { name: "Ask Claude…" });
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
    testPage.on("pageerror", (error) => {
      // The fixture's own init script reads localStorage, which a sandboxed picture refuses.
      if (!error.message.includes("The document is sandboxed"))
        problems.push(error.message);
    });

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
    const { sessions } = await apiClient.listTaskSessions(task.id);
    const workspace = sessions[0].worktree_path || sessions[0].workspace_path;
    if (!workspace) throw new Error("Missing task workspace");
    fs.writeFileSync(path.join(workspace, "login.html"), LOGIN_PAGE);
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
    // A new board is first shown whole, in silence; then its boxes, one at a time.
    await expect(page.locator("#say", { hasText: STEPS[0].say })).toBeVisible();
    await expect(page.locator(".n.dim")).toHaveCount(0);
    await expect(page.locator("#say", { hasText: STEPS[1].say })).toBeVisible();
    await expect(page.locator(".n.dim")).not.toHaveCount(0);

    // The person can take the board: drag it, zoom it, and the keyboard stays with Kandev.
    const card = async () => (await drawn.boundingBox())!;
    const before = await card();
    await testPage.mouse.move(400, 500);
    await testPage.mouse.down();
    await testPage.mouse.move(460, 530, { steps: 4 });
    await testPage.mouse.up();
    const dragged = await card();
    expect(dragged.x - before.x).toBeCloseTo(60, -1);
    expect(dragged.y - before.y).toBeCloseTo(30, -1);
    await testPage.keyboard.down("Control");
    await testPage.mouse.wheel(0, -40);
    await testPage.keyboard.up("Control");
    await expect
      .poll(async () => (await card()).width)
      .toBeGreaterThan(before.width * 1.2);

    // A small window keeps the board, as it was left, while the person uses Kandev.
    const full = await card();
    await board
      .getByRole("button", { name: "Keep the board in a small window" })
      .click();
    const small = testPage.getByTestId("thinking-board-small");
    await expect(small).toBeVisible();
    await expect
      .poll(async () => (await card()).width)
      .toBeLessThan(full.width / 2);
    const from = (await small.boundingBox())!;
    await testPage.mouse.move(from.x + 60, from.y + 90);
    await testPage.mouse.down();
    await testPage.mouse.move(from.x - 140, from.y - 10, { steps: 5 });
    await testPage.mouse.up();
    const to = (await small.boundingBox())!;
    expect([to.x - from.x, to.y - from.y]).toEqual([-200, -100]);
    await testPage.evaluate(() => {
      history.pushState(null, "", "/settings");
      dispatchEvent(new PopStateEvent("popstate"));
    });
    await expect(session.activeChat()).toHaveCount(0);
    await expect(drawn).toBeVisible();
    await testPage.goBack();
    await expect(open).toBeVisible();
    await small.click({ position: { x: 60, y: 90 } });
    await expect(small).toHaveCount(0);
    await expect
      .poll(async () => (await card()).width)
      .toBeCloseTo(full.width, 0);

    await testPage.keyboard.press("Escape");
    await expect(board).toHaveCount(0);
    await open.click();
    await expect(drawn).toBeVisible();

    // Nothing has to wait for the chat: live tasks, tables, lists, changes, questions, long answers.
    await ask(testPage, call("draw_board_kandev", THINGS));
    const now = page.locator(".n.task", { hasText: "Thinking board" });
    await expect(now).toBeVisible();
    await expect(
      page.locator(".n.task", { hasText: "An old task" }),
    ).toContainText("Not on this Kandev board");
    await expect(
      page.locator(".n.table td", { hasText: "two days" }),
    ).toBeVisible();
    await expect(page.locator(".n.list li.done")).toHaveText("The page");
    await expect(page.locator(".n.diff .add")).toContainText("signIn");
    await expect(
      page.locator(".n.picture iframe").contentFrame().getByText("Log in"),
    ).toBeVisible();
    await expect(
      page.locator(".n.picture", { hasText: "The old page" }),
    ).toContainText("Could not show missing.png");

    await ask(testPage, call("ask_user_question_kandev", QUESTION, "kandev"));
    const questions = board.getByTestId("thinking-board-questions");
    await expect(questions).toContainText("Which way do we take?");
    await questions.getByText("New page").click();
    await questions.getByRole("button", { name: "Send" }).click();
    await expect(questions).toHaveCount(0);

    await ask(testPage, `e2e:message(${JSON.stringify(LONG_ANSWER)})`);
    await board.getByRole("button", { name: "Read the whole answer" }).click();
    await expect(board.getByTestId("thinking-board-answer")).toContainText(
      "The part below the caption",
    );

    await board.getByRole("button", { name: "Close the answer" }).click();
    const place = (await now.boundingBox())!;
    await testPage.mouse.click(
      place.x + place.width / 2,
      place.y + place.height / 2,
    );
    await expect(small).toBeVisible();
    await small.getByRole("button", { name: "Close the board" }).click();
    await expect(board).toHaveCount(0);
    expect(problems).toEqual([]);
  });
});
