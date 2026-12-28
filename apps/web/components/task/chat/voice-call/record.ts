import type { Message } from "@/lib/types/http";

export type VoiceCallState = "waiting" | "connecting" | "live" | "finishing" | "ending" | "ended";

export type VoiceCallEntry = {
  seq: number;
  who: "you" | "claude" | "agent" | "tool" | "approval";
  text: string;
  at: string;
  request_id?: string;
  decision?: "allow" | "deny";
  tool?: string;
  note?: string;
};

/** The metadata of the one updated-in-place message that shows a call. */
export type VoiceCallRecord = {
  call_id: string;
  state: VoiceCallState;
  muted: boolean;
  turn_running: boolean;
  started_at: string;
  ended_at?: string;
  problem?: "signin" | "mic" | "dropped" | "failed";
  problem_text?: string;
  end_text?: string;
  entries: VoiceCallEntry[];
};

export function voiceCallRecordOf(message: Message): VoiceCallRecord | null {
  if (message.type !== "voice_call") return null;
  const record = (message.metadata as { voice_call?: VoiceCallRecord } | undefined)?.voice_call;
  return record ?? null;
}

/** The call a typed message belongs to, when it was typed into one. */
export function voiceCallIdOf(message: Message): string | null {
  const id = (message.metadata as { voice_call_id?: unknown } | undefined)?.voice_call_id;
  return typeof id === "string" && id !== "" ? id : null;
}

export function latestVoiceCall(messages: readonly Message[]): VoiceCallRecord | null {
  for (let index = messages.length - 1; index >= 0; index--) {
    const record = voiceCallRecordOf(messages[index]);
    if (record) return record;
  }
  return null;
}

export function isVoiceCallOpen(record: VoiceCallRecord | null): boolean {
  return record !== null && record.state !== "ended";
}

/** Drops typed messages that their call's block already shows. */
export function hideMessagesShownInCalls(messages: Message[]): Message[] {
  const shownCalls = new Set(messages.map((message) => voiceCallRecordOf(message)?.call_id));
  return messages.filter((message) => {
    const callId = voiceCallIdOf(message);
    return !callId || !shownCalls.has(callId);
  });
}

export type VoiceCallLine = VoiceCallEntry | { who: "typed"; text: string; at: string; id: string };

/** A call's entries with what was typed into it, in the order it happened. */
export function voiceCallLines(
  record: VoiceCallRecord,
  messages: readonly Message[],
): VoiceCallLine[] {
  const typed: VoiceCallLine[] = messages
    .filter((message) => voiceCallIdOf(message) === record.call_id)
    .map((message) => ({
      who: "typed",
      text: message.content,
      at: message.created_at,
      id: message.id,
    }));
  if (typed.length === 0) return record.entries;
  return [...record.entries, ...typed].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function countSpokenLines(lines: readonly VoiceCallLine[]): number {
  return lines.filter(({ who }) => who === "you" || who === "claude" || who === "typed").length;
}

export function voiceCallMinutes(record: VoiceCallRecord): number {
  const ms = Date.parse(record.ended_at ?? "") - Date.parse(record.started_at);
  return Number.isNaN(ms) ? 1 : Math.max(1, Math.round(ms / 60_000));
}
