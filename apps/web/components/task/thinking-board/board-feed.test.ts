import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/types/http";
import type { VoiceCallRecord } from "@/components/task/chat/voice-call/record";
import { captionOf, createBoardFeed, type BoardPageMessage, type SessionView } from "./board-feed";

const said = (id: string, author: "user" | "agent", content: string) =>
  ({ id, author_type: author, type: "message", content }) as Message;

const call = (state: VoiceCallRecord["state"], ...entries: ["you" | "claude", string][]) =>
  ({
    call_id: "call",
    state,
    entries: entries.map(([who, text], index) => ({ seq: index + 1, who, text, at: "" })),
  }) as unknown as VoiceCallRecord;

const view = (messages: Message[], isWorking = false, record: VoiceCallRecord | null = null) =>
  ({ messages, isWorking, call: record }) satisfies SessionView;

const QUESTION = "How does it start?";
const WALK = { task_id: "task", steps: [{ board: "map", say: "Look here." }] };
const ask = said("1", "user", QUESTION);
const answer = said("2", "agent", "It starts with **a click**.");

type Step = SessionView | typeof WALK | string;
type Case = [name: string, steps: Step[], shown: BoardPageMessage[]];

const CASES: Case[] = [
  ["does not replay what was said before it opened", [view([ask, answer])], []],
  ["shows work that already runs", [view([ask], true)], [{ type: "working" }]],
  [
    "shows a typed question and the answer",
    [view([]), view([ask], true), view([ask, answer])],
    [
      { type: "asked", text: QUESTION },
      { type: "working" },
      { type: "told", text: "It starts with a click." },
    ],
  ],
  [
    "shows a question typed on the board once",
    [view([]), QUESTION, view([ask])],
    [{ type: "asked", text: QUESTION }],
  ],
  [
    "stays quiet at the end when the agent walked the board",
    [view([ask], true), WALK, view([ask, answer])],
    [{ type: "working" }, { type: "walk", steps: WALK.steps }, { type: "quiet" }],
  ],
  [
    "does not repeat an old answer when a turn says nothing",
    [view([ask, answer]), view([ask, answer], true), view([ask, answer])],
    [{ type: "working" }, { type: "quiet" }],
  ],
  [
    "shows each spoken line of a call once",
    [
      view([]),
      view([], false, call("live")),
      view([], false, call("live", ["you", "Hi"])),
      view([], false, call("live", ["you", "Hi"], ["claude", "Hello."])),
      view([], false, call("ended", ["you", "Hi"], ["claude", "Hello."])),
    ],
    [
      { type: "call", live: true },
      { type: "heard", text: "Hi" },
      { type: "spoken", text: "Hello." },
      { type: "call", live: false },
    ],
  ],
];

describe("board feed", () => {
  it.each(CASES)("%s", (_name, steps, shown) => {
    const posted: BoardPageMessage[] = [];
    const feed = createBoardFeed((message) => posted.push(message));
    for (const step of steps) {
      if (typeof step === "string") feed.asked(step);
      else if ("steps" in step) feed.changed(step);
      else feed.session(step);
    }
    expect(posted).toEqual(shown);
  });

  it.each([
    ["# Title\n\n- one [link](http://x.y)\n- `two`", "Title one link two"],
    ["A. B! C? D. E.", "A. B! C? D."],
    ["Version 5.6 works.\n```ts\nconst a = 1;\n```\nDone.", "Version 5.6 works. Done."],
  ])("makes captions of %j", (markdown, caption) => {
    expect(captionOf(markdown)).toBe(caption);
  });
});
