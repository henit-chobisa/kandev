/**
 * Every task's chat reads the same way: an issue header on top and a calmer
 * transcript. The kind only changes wording and the lead-only parts.
 *
 * - "lead": the task has child cards, or it sits on the Lead workflow.
 * - "autopilot": an autopilot card (usually one a lead started).
 * - "task": any other task.
 */
export type LeadChatKind = "lead" | "autopilot" | "task";

export type LeadChatInput = {
  autopilot?: boolean | null;
  childCount: number;
  workflowName?: string | null;
};

// i18n-exempt: workflow-name comparison token, not copy.
const LEAD_WORKFLOW_NAME = "lead";

export function leadChatKind(input: LeadChatInput): LeadChatKind {
  if (input.childCount > 0) return "lead";
  if (input.workflowName?.trim().toLowerCase() === LEAD_WORKFLOW_NAME) return "lead";
  if (input.autopilot === true) return "autopilot";
  return "task";
}

export type LeadQuickReply = "done" | "status" | "pause" | "looksGood" | "askLead" | "diff";

/** What the chat shows for a kind beyond the parts every task shares. */
export type LeadChatParts = {
  cardsRow: boolean;
  blocksRow: boolean;
  modeRow: boolean;
  /** "No goal written yet." under an empty goal; false hides the goal section. */
  emptyGoal: boolean;
  quickReplies: readonly LeadQuickReply[];
  /** The composer placeholder; null keeps the composer's own. */
  placeholder: "lead" | "card" | null;
  instructions: "lead" | "card";
};

const LEAD_PARTS: LeadChatParts = {
  cardsRow: true,
  blocksRow: false,
  modeRow: false,
  emptyGoal: true,
  quickReplies: ["done", "status", "pause"],
  placeholder: "lead",
  instructions: "lead",
};

const AUTOPILOT_PARTS: LeadChatParts = {
  cardsRow: false,
  blocksRow: true,
  modeRow: true,
  emptyGoal: true,
  quickReplies: ["looksGood", "askLead", "diff"],
  placeholder: "card",
  instructions: "card",
};

/** A plain task shows only rows that have data and nothing that names a lead. */
export function leadChatParts(kind: LeadChatKind, blocksCount: number): LeadChatParts {
  if (kind === "lead") return LEAD_PARTS;
  if (kind === "autopilot") return AUTOPILOT_PARTS;
  return {
    cardsRow: false,
    blocksRow: blocksCount > 0,
    modeRow: false,
    emptyGoal: false,
    quickReplies: ["looksGood", "diff"],
    placeholder: null,
    instructions: "card",
  };
}
