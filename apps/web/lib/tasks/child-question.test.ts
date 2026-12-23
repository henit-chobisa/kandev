import { describe, expect, it } from "vitest";
import { parseChildQuestion } from "./child-question";

const questions = [
  {
    id: "base",
    title: "PDF base",
    prompt: "Which branch and sha do I rebase onto?",
    options: [
      { option_id: "q1_opt1", label: "PDF branch + sha", description: "Send it. (Recommended)" },
      { option_id: "q1_opt2", label: "Open on #256 now", description: "Skips order." },
    ],
  },
];

export const CHILD_QUESTION_TEXT = `AUTOPILOT CHILD QUESTION

Child task: PPTX artifact: slides and strip (e807e558-288e-49b0-a9c6-89209b249a84)
Parent task: Artifact types (48e33d0d-dc06-4102-9891-7cabc443ca81)
Question ID: d3f50563
Context: Design passed.

Needs the PDF base.

Questions:
${JSON.stringify(questions, null, 2)}

Reply to this child with message_task_kandev using task_id=e807, reply_to_question_id=d3f5, and your answer as the prompt.`;

describe("parseChildQuestion", () => {
  it("reads the child, context, questions and options", () => {
    const q = parseChildQuestion(CHILD_QUESTION_TEXT);
    expect(q?.childTitle).toBe("PPTX artifact: slides and strip");
    expect(q?.context).toBe("Design passed.\n\nNeeds the PDF base.");
    expect(q?.questions[0].title).toBe("PDF base");
    expect(q?.questions[0].options.map((o) => o.label)).toEqual([
      "PDF branch + sha",
      "Open on #256 now",
    ]);
  });

  it.each(["hello", "AUTOPILOT CHILD QUESTION\n\nQuestions:\n[ {broken", ""])(
    "returns null for %j",
    (text) => {
      expect(parseChildQuestion(text)).toBeNull();
    },
  );
});
