"use client";

import { useCallback } from "react";
import { create } from "zustand";
import { useAppStore } from "@/components/state-provider";
import { useTaskById } from "@/hooks/domains/kanban/use-task-by-id";
import { resolveModelSelectorAgentName } from "@/components/task/model-selector-provider";
import { isPassthroughSession } from "@/lib/session/is-passthrough-session";
import { getWebSocketClient } from "@/lib/ws/connection";
import { WebSocketRequestError } from "@/lib/ws/request-error";
import type { Message } from "@/lib/types/http";
import { isVoiceCallOpen, latestVoiceCall } from "./record";

const CLAUDE_AGENT = "claude-acp";
const HOST_EXECUTOR_TYPES = new Set(["local", "local_pc", "worktree"]);
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const REQUEST_TIMEOUT_MS = 60_000;
const NO_MESSAGES: Message[] = [];

export type VoiceCallError = { code: string; text: string; otherTaskId?: string };

type VoiceCallUIState = {
  errors: Record<string, VoiceCallError | undefined>;
  dismissed: Record<string, true | undefined>;
  setError: (sessionId: string, error?: VoiceCallError) => void;
  dismiss: (callId: string) => void;
};

/** What the button and the strip share and the server does not keep. */
export const useVoiceCallUI = create<VoiceCallUIState>((set) => ({
  errors: {},
  dismissed: {},
  setError: (sessionId, error) =>
    set((state) => ({ errors: { ...state.errors, [sessionId]: error } })),
  dismiss: (callId) => set((state) => ({ dismissed: { ...state.dismissed, [callId]: true } })),
}));

function toVoiceCallError(error: unknown): VoiceCallError {
  if (error instanceof WebSocketRequestError) {
    const otherTaskId = error.details?.other_task_id;
    return {
      code: error.code ?? "failed",
      text: error.message,
      otherTaskId: typeof otherTaskId === "string" ? otherTaskId : undefined,
    };
  }
  return { code: "failed", text: error instanceof Error ? error.message : String(error) };
}

export type VoiceCallAction =
  | "start"
  | "end"
  | "mute"
  | "answer"
  | "cancel_wait"
  | "open_mic_settings";

export type SendVoiceCall = (
  action: VoiceCallAction,
  extra?: { muted?: boolean; request_id?: string; behavior?: "allow" | "deny" },
) => Promise<void>;

/** Sends a call action; a refusal shows in the call strip. */
export function useSendVoiceCall(sessionId: string): SendVoiceCall {
  const setError = useVoiceCallUI((state) => state.setError);
  return useCallback<SendVoiceCall>(
    async (action, extra) => {
      const client = getWebSocketClient();
      if (!client) return;
      setError(sessionId);
      try {
        await client.request(
          `voice_call.${action}`,
          { session_id: sessionId, ...extra },
          REQUEST_TIMEOUT_MS,
        );
      } catch (error) {
        setError(sessionId, toVoiceCallError(error));
      }
    },
    [sessionId, setError],
  );
}

export function useSessionMessages(sessionId: string | null): Message[] {
  return useAppStore((state) => (sessionId && state.messages?.bySession[sessionId]) || NO_MESSAGES);
}

export function useVoiceCall(sessionId: string | null) {
  // Selects the record itself, so streaming messages do not re-render the caller.
  const record = useAppStore((state) =>
    latestVoiceCall((sessionId && state.messages?.bySession[sessionId]) || NO_MESSAGES),
  );
  const isOnCall = isVoiceCallOpen(record);
  // A call still waiting for its turn has not taken the session over yet.
  return { record, isOnCall, isHolding: isOnCall && record?.state !== "waiting" };
}

export type VoiceCallAvailability =
  | { hidden: true }
  | { hidden: false; reason?: "notLocal" | "remoteExecutor" | "notStarted" };

/** Whether this session can take a call from this window. The server decides again. */
export function useVoiceCallAvailability(
  sessionId: string | null,
  taskId: string | null,
): VoiceCallAvailability {
  const session = useAppStore((state) =>
    sessionId ? (state.taskSessions.items[sessionId] ?? null) : null,
  );
  const agentName = useAppStore((state) =>
    resolveModelSelectorAgentName(session, state.agentProfiles?.items ?? []),
  );
  const metadata = useTaskById(taskId)?.metadata;
  const isManaged = Boolean(metadata?.coordinator_id || metadata?.["kandev.managed_by_plugin"]);
  if (!session || agentName !== CLAUDE_AGENT || isPassthroughSession(session) || isManaged) {
    return { hidden: true };
  }
  if (!LOOPBACK_HOSTS.has(window.location.hostname)) return { hidden: false, reason: "notLocal" };
  const executorType = (session.executor_snapshot as { executor_type?: string } | undefined)
    ?.executor_type;
  if (executorType && !HOST_EXECUTOR_TYPES.has(executorType)) {
    return { hidden: false, reason: "remoteExecutor" };
  }
  return { hidden: false, reason: session.state === "CREATED" ? "notStarted" : undefined };
}
