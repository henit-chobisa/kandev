import { createContext, useContext } from "react";
import type { Message } from "@/lib/types/http";
import type { RenderItem } from "@/hooks/use-processed-messages";
import type { LeadChatKind } from "@/lib/tasks/lead-chat";

/** How a message from another agent reached this chat. */
export type LeadNoteVerb = "steered" | "answered" | "asked" | "message";

export type LeadNote = {
  /** "lead": from this card's parent lead; "card": from one of this lead's cards. */
  from: "lead" | "card";
  title: string;
  verb: LeadNoteVerb;
};

export type LeadChatContextValue = {
  kind: LeadChatKind;
  taskId: string;
  /** Messages other agents sent here, keyed by message id. */
  notes: ReadonlyMap<string, LeadNote>;
  /** Sends text to this task as the owner (quick replies, ticked attention items). */
  sendText: (text: string) => void;
};

/** Set only inside a lead or autopilot task's chat; null everywhere else. */
export const LeadChatContext = createContext<LeadChatContextValue | null>(null);

export function useLeadChat(): LeadChatContextValue | null {
  return useContext(LeadChatContext);
}

type SenderMetadata = {
  sender_task_id?: string;
  sender_task_title?: string;
  parent_question?: boolean;
  parent_question_id?: string;
};

/**
 * Classifies every message another agent sent into this chat. A message from
 * the parent with `parent_question_id` answers a question; one recorded inside
 * a turn the agent was already running steered it; anything else is a plain
 * message. A card's question to its lead is "asked".
 */
export function leadNotesOf(
  messages: readonly Message[],
  parentTaskId: string | null,
): Map<string, LeadNote> {
  const notes = new Map<string, LeadNote>();
  const turnsWithAgentOutput = new Set<string>();
  for (const message of messages) {
    if (message.author_type === "agent") {
      if (message.turn_id) turnsWithAgentOutput.add(message.turn_id);
      continue;
    }
    const metadata = message.metadata as SenderMetadata | undefined;
    const senderId = metadata?.sender_task_id;
    if (!senderId || senderId === message.task_id) continue;
    const fromLead = parentTaskId !== null && senderId === parentTaskId;
    let verb: LeadNoteVerb = "message";
    if (metadata?.parent_question) verb = "asked";
    else if (metadata?.parent_question_id) verb = "answered";
    else if (message.turn_id && turnsWithAgentOutput.has(message.turn_id)) verb = "steered";
    notes.set(message.id, {
      from: fromLead ? "lead" : "card",
      title: metadata?.sender_task_title ?? "",
      verb,
    });
  }
  return notes;
}

export type AttentionSplit = { body: string; items: string[] };

const OPEN_TASK_ITEM = /^\s*[-*+]\s+\[ \]\s+(.+?)\s*$/;

/** Pulls the open `- [ ] …` items out of an agent message; the rest stays markdown. */
export function splitAttentionItems(content: string): AttentionSplit {
  const items: string[] = [];
  const kept: string[] = [];
  for (const line of content.split("\n")) {
    const match = OPEN_TASK_ITEM.exec(line);
    if (match) items.push(match[1]);
    else kept.push(line);
  }
  return { body: items.length > 0 ? kept.join("\n").trimEnd() : content, items };
}

/** Milliseconds since the epoch, or null for a missing or bad timestamp. */
export function timeOf(value: string | undefined | null): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

/** When a transcript row happened: its (first) message's creation time. */
export function itemTime(item: RenderItem): number | null {
  if (item.type === "message") return timeOf(item.message.created_at);
  if (item.type === "turn_group") return timeOf(item.messages[0]?.created_at);
  return null;
}

/** The first row newer than `since`, as its render key; null when there is none. */
export function firstItemAfter(
  items: readonly RenderItem[],
  since: number | null,
  keyOf: (item: RenderItem) => string,
): string | null {
  if (since === null) return null;
  for (const item of items) {
    const time = itemTime(item);
    if (time !== null && time > since) return keyOf(item);
  }
  return null;
}

/** Wall-clock seconds a tool-call group spans, from its first start to its last update. */
export function groupSpanSeconds(messages: readonly Message[]): number | null {
  let start: number | null = null;
  let end: number | null = null;
  for (const message of messages) {
    const created = timeOf(message.created_at);
    const updated = timeOf(message.updated_at) ?? created;
    if (created !== null && (start === null || created < start)) start = created;
    if (updated !== null && (end === null || updated > end)) end = updated;
  }
  if (start === null || end === null) return null;
  return Math.max(0, Math.round((end - start) / 1000));
}

/** Local calendar day of a timestamp, as a comparable key. */
export function dayKey(time: number): string {
  const date = new Date(time);
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

const TOOL_TYPES = new Set(["tool_call", "tool_edit", "tool_read", "tool_execute", "tool_search"]);
const DONE_STATUSES = new Set(["complete", "error", "cancelled"]);
const LIVE_LABEL_MAX = 60;

/**
 * What a running agent is doing: the newest unfinished tool call's short
 * label (null when none is running) and when the current turn started.
 */
export function liveActivityOf(messages: readonly Message[]): {
  label: string | null;
  since: number | null;
} {
  let label: string | null = null;
  for (let index = messages.length - 1; index >= 0 && label === null; index--) {
    const message = messages[index];
    if (!TOOL_TYPES.has(message.type)) continue;
    const metadata = message.metadata as { title?: string; status?: string } | undefined;
    if (metadata?.status && DONE_STATUSES.has(metadata.status)) continue;
    const text = (metadata?.title || message.content || "").trim().split("\n")[0];
    if (text) label = text.length > LIVE_LABEL_MAX ? `${text.slice(0, LIVE_LABEL_MAX)}…` : text;
  }
  const turnId = [...messages].reverse().find((message) => message.turn_id)?.turn_id;
  const first = turnId ? messages.find((message) => message.turn_id === turnId) : undefined;
  return { label, since: timeOf(first?.created_at) };
}

const LAST_SEEN_PREFIX = "kandev.leadChat.lastSeen.";

export function readLastSeen(taskId: string): number | null {
  try {
    const raw = window.localStorage.getItem(LAST_SEEN_PREFIX + taskId);
    const value = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeLastSeen(taskId: string, time: number): void {
  try {
    window.localStorage.setItem(LAST_SEEN_PREFIX + taskId, String(time));
  } catch {
    // Storage can be full or blocked; the divider is a convenience.
  }
}
