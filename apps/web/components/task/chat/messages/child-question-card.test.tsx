import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { StateProvider } from "@/components/state-provider";
import { ToastProvider } from "@/components/toast-provider";
import { sessionId, taskId, type Message } from "@/lib/types/http";
import { CHILD_QUESTION_TEXT } from "@/lib/tasks/child-question.test";
import { ChatMessage } from "./chat-message";

afterEach(cleanup);

function renderContent(content: string, parentQuestion = true) {
  const comment = {
    id: "m1",
    session_id: sessionId("s1"),
    task_id: taskId("t1"),
    author_type: "user",
    content,
    type: "message",
    created_at: "2026-09-30T10:00:00Z",
    metadata: { parent_question: parentQuestion, sender_task_id: "child-1" },
  } as Message;
  return render(
    <StateProvider>
      <ToastProvider>
        <ChatMessage comment={comment} label="User" className="" />
      </ToastProvider>
    </StateProvider>,
  );
}

describe("child question in chat", () => {
  it("renders a card with title, prompt and option labels and no raw JSON", () => {
    renderContent(CHILD_QUESTION_TEXT);
    expect(screen.getByTestId("child-question-card")).toBeTruthy();
    expect(screen.getByText("PPTX artifact: slides and strip asks:")).toBeTruthy();
    expect(screen.getByText("PDF base")).toBeTruthy();
    expect(screen.getByText("Which branch and sha do I rebase onto?")).toBeTruthy();
    expect(screen.getByText("PDF branch + sha")).toBeTruthy();
    expect(document.body.textContent).not.toContain('"option_id"');
    expect(document.body.textContent).not.toContain("[\n");
  });

  it("falls back to the plain text when the block does not parse", () => {
    renderContent("AUTOPILOT CHILD QUESTION\n\nQuestions:\n[ {broken");
    expect(screen.queryByTestId("child-question-card")).toBeNull();
    expect(document.body.textContent).toContain("AUTOPILOT CHILD QUESTION");
  });
});
