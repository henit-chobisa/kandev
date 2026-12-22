import { describe, expect, it } from "vitest";
import { leadChatKind, leadChatParts, type LeadChatInput, type LeadChatParts } from "./lead-chat";

type Row = {
  name: string;
  input: LeadChatInput;
  blocksCount: number;
  kind: ReturnType<typeof leadChatKind>;
  parts: LeadChatParts;
};

const ROWS: Row[] = [
  {
    name: "plain task: no lead rows, no empty goal, the composer's own placeholder",
    input: { autopilot: false, childCount: 0, workflowName: "Dev Loop" },
    blocksCount: 0,
    kind: "task",
    parts: {
      cardsRow: false,
      blocksRow: false,
      modeRow: false,
      emptyGoal: false,
      quickReplies: ["looksGood", "diff"],
      placeholder: null,
      instructions: "card",
    },
  },
  {
    name: "plain task with blocks: the Blocks row shows",
    input: { childCount: 0 },
    blocksCount: 2,
    kind: "task",
    parts: {
      cardsRow: false,
      blocksRow: true,
      modeRow: false,
      emptyGoal: false,
      quickReplies: ["looksGood", "diff"],
      placeholder: null,
      instructions: "card",
    },
  },
  {
    name: "lead (child cards): Cards row, pause chip, lead placeholder",
    input: { autopilot: false, childCount: 3 },
    blocksCount: 0,
    kind: "lead",
    parts: {
      cardsRow: true,
      blocksRow: false,
      modeRow: false,
      emptyGoal: true,
      quickReplies: ["done", "status", "pause"],
      placeholder: "lead",
      instructions: "lead",
    },
  },
  {
    name: "lead (Lead workflow, no cards yet)",
    input: { childCount: 0, workflowName: " Lead " },
    blocksCount: 0,
    kind: "lead",
    parts: {
      cardsRow: true,
      blocksRow: false,
      modeRow: false,
      emptyGoal: true,
      quickReplies: ["done", "status", "pause"],
      placeholder: "lead",
      instructions: "lead",
    },
  },
  {
    name: "autopilot: Blocks and Mode rows, ask-the-lead chip, card placeholder",
    input: { autopilot: true, childCount: 0 },
    blocksCount: 0,
    kind: "autopilot",
    parts: {
      cardsRow: false,
      blocksRow: true,
      modeRow: true,
      emptyGoal: true,
      quickReplies: ["looksGood", "askLead", "diff"],
      placeholder: "card",
      instructions: "card",
    },
  },
];

describe("lead chat kind and parts", () => {
  it.each(ROWS)("$name", ({ input, blocksCount, kind, parts }) => {
    expect(leadChatKind(input)).toBe(kind);
    expect(leadChatParts(kind, blocksCount)).toEqual(parts);
  });
});
