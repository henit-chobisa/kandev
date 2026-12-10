import type { ClarificationRequestMetadata, Message } from "@/lib/types/http";
import {
  isPendingClarificationMessage,
  isPendingPermissionMessage,
} from "@/lib/utils/pending-clarification";

/**
 * What a push notification asked the task page to open on. iOS web push shows
 * no action buttons, so the tap itself lands on the answer: the backend's
 * `webpush.AttentionURL` writes these query keys and the task page reads them.
 */
export type AttentionIntent =
  | { kind: "permission"; pendingId: string }
  | { kind: "question"; pendingId: string }
  | { kind: "stalled" }
  | { kind: "failed" }
  | { kind: "done" };

/** Query keys the landing owns; all of them are dropped when the sheet closes. */
const ATTENTION_KEYS = ["attention", "pending", "q"] as const;

export function parseAttention(search: URLSearchParams | string): AttentionIntent | null {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const kind = params.get("attention");
  switch (kind) {
    case "permission": {
      const pendingId = params.get("pending");
      return pendingId ? { kind, pendingId } : null;
    }
    case "question": {
      const pendingId = params.get("q");
      return pendingId ? { kind, pendingId } : null;
    }
    case "stalled":
    case "failed":
    case "done":
      return { kind };
    default:
      return null;
  }
}

/** The same location without the landing's query keys. */
export function withoutAttention(pathname: string, search: URLSearchParams | string): string {
  const params = new URLSearchParams(search);
  for (const key of ATTENTION_KEYS) params.delete(key);
  const rest = params.toString();
  return rest ? `${pathname}?${rest}` : pathname;
}

export type AskState = "loading" | "pending" | "handled";

export function findPermissionMessage(
  messages: readonly Message[] | undefined,
  pendingId: string,
): Message | undefined {
  return messages?.find(
    (message) =>
      message.type === "permission_request" &&
      (message.metadata as { pending_id?: string } | undefined)?.pending_id === pendingId,
  );
}

export function findClarificationBundle(
  messages: readonly Message[] | undefined,
  pendingId: string,
): Message[] {
  return (messages ?? []).filter(
    (message) =>
      message.type === "clarification_request" &&
      (message.metadata as ClarificationRequestMetadata | undefined)?.pending_id === pendingId,
  );
}

/**
 * Whether the ask a push named is still waiting. Until the session's history
 * has loaded a missing ask is "loading"; after that a missing or resolved ask
 * is "handled" (answered elsewhere, expired, or a stale link).
 */
export function askState(
  intent: AttentionIntent,
  messages: readonly Message[] | undefined,
  historyLoaded: boolean,
): AskState {
  if (intent.kind === "permission") {
    const message = findPermissionMessage(messages, intent.pendingId);
    if (message) return isPendingPermissionMessage(message) ? "pending" : "handled";
    return historyLoaded ? "handled" : "loading";
  }
  if (intent.kind === "question") {
    const bundle = findClarificationBundle(messages, intent.pendingId);
    if (bundle.length > 0) {
      return bundle.some(isPendingClarificationMessage) ? "pending" : "handled";
    }
    return historyLoaded ? "handled" : "loading";
  }
  return "pending";
}
