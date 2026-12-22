import { beforeEach, describe, expect, it } from "vitest";
import type { ClarificationInboxBundle } from "@/lib/types/clarification-inbox";
import type { ClarificationQuestion, Message } from "@/lib/types/http";
import {
  askToastQueue,
  firstQuestion,
  hideQuestion,
  isShortChoice,
  readHiddenQuestions,
} from "./ask-toasts";

function question(id: string, options: Array<[string, string]>): ClarificationQuestion {
  return {
    id,
    title: "",
    prompt: `Prompt ${id}`,
    options: options.map(([label, description], i) => ({
      option_id: `${id}-o${i}`,
      label,
      description,
    })),
  };
}

function bundle(pendingId: string, taskId: string, createdAt: string, questions = 1) {
  const messages = Array.from({ length: questions }, (_, i) => ({
    id: `${pendingId}-m${i}`,
    session_id: "s1",
    metadata: {
      pending_id: pendingId,
      session_id: "s1",
      question_id: `q${i}`,
      question_index: questions - 1 - i,
      question: question(`q${i}`, [["Yes", ""]]),
    },
  })) as unknown as Message[];
  return {
    pending_id: pendingId,
    task_id: taskId,
    session_id: "s1",
    session_state: "WAITING_FOR_INPUT",
    task_title: `Task ${taskId}`,
    created_at: createdAt,
    context: "",
    messages,
  } satisfies ClarificationInboxBundle;
}

const NONE = new Set<string>();
// Time order is b, c, a: unlike the id order, so the sort is pinned.
const a = bundle("p-a", "t-a", "2026-12-15T09:10:00Z");
const b = bundle("p-b", "t-b", "2026-12-15T09:00:00Z");
const c = bundle("p-c", "t-c", "2026-12-15T09:05:00Z");

describe("askToastQueue", () => {
  const ids = (list: ClarificationInboxBundle[]) => list.map((item) => item.pending_id);
  it.each([
    {
      name: "newest last, two visible, older behind the chip",
      pathname: "/",
      hidden: NONE,
      keep: NONE,
      visible: ["p-c", "p-a"],
      older: ["p-b"],
    },
    {
      name: "the open task's question is left to its chat",
      pathname: "/t/t-c",
      hidden: NONE,
      keep: NONE,
      visible: ["p-b", "p-a"],
      older: [],
    },
    {
      name: "a hidden question is left out",
      pathname: "/",
      hidden: new Set(["p-b"]),
      keep: NONE,
      visible: ["p-c", "p-a"],
      older: [],
    },
    {
      name: "an answer in its Undo window stays even on its own task",
      pathname: "/t/t-c",
      hidden: new Set(["p-c"]),
      keep: new Set(["p-c"]),
      visible: ["p-c", "p-a"],
      older: ["p-b"],
    },
  ])("$name", ({ pathname, hidden, keep, visible, older }) => {
    const queue = askToastQueue([c, a, b], { pathname, hiddenIds: hidden, keepIds: keep });
    expect(ids(queue.visible)).toEqual(visible);
    expect(ids(queue.older)).toEqual(older);
  });
});

describe("questions hidden with ✕", () => {
  beforeEach(() => window.localStorage.clear());
  const ids = (list: ClarificationInboxBundle[]) => list.map((item) => item.pending_id);
  it.each([
    {
      name: "stay hidden after a remount",
      hides: [["w1", "p-a", [a, b, c]]],
      pending: [a, b, c],
      stored: ["p-a"],
      visible: ["p-b", "p-c"],
    },
    {
      name: "do not hide a new question",
      hides: [["w1", "p-a", [a]]],
      pending: [a, b],
      stored: ["p-a"],
      visible: ["p-b"],
    },
    {
      name: "are dropped once answered",
      hides: [
        ["w1", "p-a", [a, b]],
        ["w1", "p-b", [b]],
      ],
      pending: [a, b],
      stored: ["p-b"],
      visible: ["p-a"],
    },
    {
      name: "stay in their own workspace",
      hides: [["w2", "p-a", [a]]],
      pending: [a],
      stored: [],
      visible: ["p-a"],
    },
  ] as Array<{
    name: string;
    hides: Array<[string, string, ClarificationInboxBundle[]]>;
    pending: ClarificationInboxBundle[];
    stored: string[];
    visible: string[];
  }>)("$name", ({ hides, pending, stored, visible }) => {
    for (const [workspaceId, pendingId, list] of hides) hideQuestion(workspaceId, pendingId, list);
    const hiddenIds = readHiddenQuestions("w1");
    expect([...hiddenIds]).toEqual(stored);
    const queue = askToastQueue(pending, { pathname: "/", hiddenIds, keepIds: NONE });
    expect(ids(queue.visible)).toEqual(visible);
  });
});

describe("ask toast helpers", () => {
  it("firstQuestion takes the lowest question_index and counts the bundle", () => {
    const asked = firstQuestion(bundle("p-m", "t-m", "2026-12-15T09:00:00Z", 3));
    expect(asked?.questionId).toBe("q2");
    expect(asked?.total).toBe(3);
  });

  it.each([
    {
      name: "two short options",
      options: [
        ["Yes, push", ""],
        ["No, stop", ""],
      ],
      want: true,
    },
    {
      name: "a description",
      options: [
        ["main", "The default"],
        ["dev", ""],
      ],
      want: false,
    },
    {
      name: "three options",
      options: [
        ["a", ""],
        ["b", ""],
        ["c", ""],
      ],
      want: false,
    },
    {
      name: "a long label",
      options: [
        ["Next: stage checks in runs, all of them", ""],
        ["No", ""],
      ],
      want: false,
    },
  ] as Array<{ name: string; options: Array<[string, string]>; want: boolean }>)(
    "isShortChoice: $name",
    ({ options, want }) => {
      expect(isShortChoice(question("q", options))).toBe(want);
    },
  );
});
