import type { Message } from "@/lib/types/http";
import type {
  ThinkingBoards,
  ThinkingBoardStep,
  ThinkingBoardUpdate,
} from "@/lib/types/thinking-board";
import { voiceCallIdOf, type VoiceCallRecord } from "@/components/task/chat/voice-call/record";

export type BoardWords = Record<
  "ask" | "hint" | "idle" | "listen" | "think" | "talk" | "thinking",
  string
>;

/** What the board page understands (public/thinking-board/index.html, `ON`). */
export type BoardPageMessage =
  | { type: "words"; words: BoardWords }
  | { type: "look"; look: "light" | "dark" }
  | { type: "boards"; boards: ThinkingBoards; wiped?: boolean; live?: boolean }
  | { type: "walk"; steps: ThinkingBoardStep[] }
  | { type: "call"; live: boolean }
  | { type: "heard" | "spoken" | "asked" | "told"; text: string }
  | { type: "working" | "quiet" };

export type SessionView = {
  messages: readonly Message[];
  isWorking: boolean;
  call: VoiceCallRecord | null;
};

const MAX_TOLD_SENTENCES = 4;

/** A chat answer as captions: no markdown, and only its beginning. */
export function captionOf(markdown: string): string {
  const plain = markdown
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s*(#{1,6}|[-*+]|\d+\.|>)\s+/gm, "")
    .replace(/[*`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const sentences = plain.match(/.+?(?:[.!?]+(?=\s|$)|$)/g) ?? [];
  return sentences.slice(0, MAX_TOLD_SENTENCES).join("").trim();
}

export function lastAnswer(messages: readonly Message[]) {
  return lastOf(messages, "agent");
}

function lastOf(messages: readonly Message[], author: Message["author_type"]) {
  return messages.findLast(
    (message) =>
      message.author_type === author && (message.type === "message" || message.type === "content"),
  );
}

/** Turns what happens in the session into what the board page shows. */
export function createBoardFeed(post: (message: BoardPageMessage) => void) {
  let previous: SessionView | null = null;
  let hasWalkedThisTurn = false;
  let answerBeforeTurn: string | undefined;
  let askedHere: string | null = null;

  function showSpokenLines(call: VoiceCallRecord, before: VoiceCallRecord | null) {
    const isSameCall = before?.call_id === call.call_id;
    const seen = isSameCall ? Math.max(0, ...before.entries.map(({ seq }) => seq)) : 0;
    for (const entry of call.entries) {
      if (entry.seq <= seen) continue;
      if (entry.who === "you") post({ type: "heard", text: entry.text });
      if (entry.who === "claude") post({ type: "spoken", text: entry.text });
    }
  }

  function showTypedMessage(view: SessionView, before: SessionView) {
    const typed = lastOf(view.messages, "user");
    if (!typed || typed.id === lastOf(before.messages, "user")?.id) return;
    if (typed.content === askedHere) {
      askedHere = null;
      return;
    }
    post({ type: voiceCallIdOf(typed) ? "heard" : "asked", text: typed.content });
  }

  function showTurn(view: SessionView, before: SessionView, isLive: boolean) {
    if (view.isWorking && !before.isWorking) {
      hasWalkedThisTurn = false;
      answerBeforeTurn = lastOf(before.messages, "agent")?.id;
      post({ type: "working" });
    }
    if (view.isWorking || !before.isWorking) return;
    const answer = lastOf(view.messages, "agent");
    const text = answer && answer.id !== answerBeforeTurn ? captionOf(answer.content) : "";
    if (text && !isLive && !hasWalkedThisTurn) post({ type: "told", text });
    else post({ type: "quiet" });
  }

  return {
    /** A message typed on the board shows at once, also when it has to wait for its turn. */
    asked(text: string) {
      askedHere = text;
      post({ type: "asked", text });
    },
    changed({ boards, wiped, steps }: ThinkingBoardUpdate) {
      if (boards) post({ type: "boards", boards, wiped });
      if (!steps) return;
      hasWalkedThisTurn = true;
      post({ type: "walk", steps });
    },
    session(view: SessionView) {
      const before = previous;
      previous = view;
      const isLive = view.call?.state === "live";
      if (!before) {
        // Opened in the middle of things: show the state, do not replay the past.
        answerBeforeTurn = lastOf(view.messages, "agent")?.id;
        if (isLive) post({ type: "call", live: true });
        if (view.isWorking && !isLive) post({ type: "working" });
        return;
      }
      if (isLive !== (before.call?.state === "live")) post({ type: "call", live: isLive });
      showTypedMessage(view, before);
      if (view.call) showSpokenLines(view.call, before.call);
      showTurn(view, before, isLive);
    },
  };
}
