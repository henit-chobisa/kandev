import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/types/http";
import {
  countSpokenLines,
  hideMessagesShownInCalls,
  latestVoiceCall,
  voiceCallLines,
  voiceCallMinutes,
  type VoiceCallRecord,
} from "./record";

const at = (second: number) => new Date(Date.UTC(2026, 11, 28, 10, 0, second)).toISOString();

const record: VoiceCallRecord = {
  call_id: "call-1",
  state: "ended",
  muted: false,
  turn_running: false,
  started_at: at(0),
  ended_at: at(125),
  entries: [
    { seq: 1, who: "you", text: "spoken", at: at(1) },
    { seq: 2, who: "claude", text: "reply", at: at(3) },
    { seq: 3, who: "tool", text: "ls", at: at(4) },
  ],
};

function message(id: string, fields: Partial<Message>): Message {
  return { id, type: "message", content: id, created_at: at(2), ...fields } as Message;
}

const block = message("block", { type: "voice_call", metadata: { voice_call: record } });
const typed = message("typed", { author_type: "user", metadata: { voice_call_id: "call-1" } });
const plain = message("plain", { author_type: "user" });

describe("voice call record", () => {
  it.each([
    { name: "block loaded", given: [block, typed, plain], shown: ["block", "plain"] },
    { name: "block not loaded", given: [typed, plain], shown: ["typed", "plain"] },
  ])("shows a typed message once: $name", ({ given, shown }) => {
    expect(hideMessagesShownInCalls(given).map(({ id }) => id)).toEqual(shown);
  });

  it("puts typed messages among the entries by time and counts the spoken and typed lines", () => {
    const lines = voiceCallLines(record, [block, typed, plain]);
    expect(lines.map((line) => line.text)).toEqual(["spoken", "typed", "reply", "ls"]);
    expect(countSpokenLines(lines)).toBe(3);
    expect(voiceCallMinutes(record)).toBe(2);
  });

  it("reads the newest call", () => {
    const newer = { ...record, call_id: "call-2" };
    const second = message("second", { type: "voice_call", metadata: { voice_call: newer } });
    expect(latestVoiceCall([block, second, plain])?.call_id).toBe("call-2");
    expect(latestVoiceCall([plain])).toBeNull();
  });
});
