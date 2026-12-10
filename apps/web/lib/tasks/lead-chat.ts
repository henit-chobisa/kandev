/**
 * Lead and autopilot tasks read as the agent's home: an issue header on top
 * and a calmer transcript. This is the one rule that decides which tasks get
 * that look; every other task keeps today's chat.
 *
 * - "lead": the task has child cards, or it sits on the Lead workflow.
 * - "autopilot": an autopilot card (usually one a lead started).
 */
export type LeadChatKind = "lead" | "autopilot";

export type LeadChatInput = {
  autopilot?: boolean | null;
  childCount: number;
  workflowName?: string | null;
};

// i18n-exempt: workflow-name comparison token, not copy.
const LEAD_WORKFLOW_NAME = "lead";

export function leadChatKind(input: LeadChatInput): LeadChatKind | null {
  if (input.childCount > 0) return "lead";
  if (input.workflowName?.trim().toLowerCase() === LEAD_WORKFLOW_NAME) return "lead";
  if (input.autopilot === true) return "autopilot";
  return null;
}
