import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/types/http";
import { askState, parseAttention, withoutAttention, type AttentionIntent } from "./attention";

describe("parseAttention", () => {
  it.each<[string, string, AttentionIntent | null]>([
    [
      "permission",
      "attention=permission&pending=p1&sessionId=s1",
      { kind: "permission", pendingId: "p1" },
    ],
    ["question", "attention=question&q=q1", { kind: "question", pendingId: "q1" }],
    ["stalled", "attention=stalled&sessionId=s1", { kind: "stalled" }],
    ["failed", "attention=failed", { kind: "failed" }],
    ["done", "attention=done", { kind: "done" }],
    ["permission without id", "attention=permission", null],
    ["question without id", "attention=question&pending=p1", null],
    ["unknown intent", "attention=other", null],
    ["no intent", "sessionId=s1", null],
  ])("%s", (_name, search, want) => {
    expect(parseAttention(search)).toEqual(want);
  });
});

describe("withoutAttention", () => {
  it("drops only the landing keys", () => {
    expect(withoutAttention("/t/1", "attention=question&q=q1&sessionId=s1")).toBe(
      "/t/1?sessionId=s1",
    );
    expect(withoutAttention("/t/1", "attention=permission&pending=p1")).toBe("/t/1");
  });
});

function message(type: Message["type"], metadata: Record<string, unknown>): Message {
  return { id: "m", type, metadata } as unknown as Message;
}

describe("askState", () => {
  const permission: AttentionIntent = { kind: "permission", pendingId: "p1" };
  const question: AttentionIntent = { kind: "question", pendingId: "q1" };
  it.each<[string, AttentionIntent, Message[] | undefined, boolean, string]>([
    [
      "permission pending",
      permission,
      [message("permission_request", { pending_id: "p1" })],
      true,
      "pending",
    ],
    [
      "permission answered",
      permission,
      [message("permission_request", { pending_id: "p1", status: "approved" })],
      true,
      "handled",
    ],
    ["permission not loaded", permission, undefined, false, "loading"],
    ["permission gone", permission, [], true, "handled"],
    [
      "question pending",
      question,
      [message("clarification_request", { pending_id: "q1", status: "pending" })],
      true,
      "pending",
    ],
    [
      "question answered",
      question,
      [message("clarification_request", { pending_id: "q1", status: "answered" })],
      true,
      "handled",
    ],
    ["stalled", { kind: "stalled" }, undefined, false, "pending"],
  ])("%s", (_name, intent, messages, loaded, want) => {
    expect(askState(intent, messages, loaded)).toBe(want);
  });
});
