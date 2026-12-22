"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAppStore } from "@/components/state-provider";
import {
  listPendingClarifications,
  type ClarificationPendingBundle,
} from "@/lib/api/domains/clarification-pending-api";
import type { BackendMessageType } from "@/lib/types/backend";
import {
  INBOX_PERIODIC_REFRESH_MS,
  useInboxWsRefresh,
} from "@/hooks/domains/needs-you-inbox/use-inbox-ws-refresh";

// The same WS actions that tell the Needs-you Inbox a question appeared or
// went away.
const PENDING_QUESTION_EVENTS: readonly BackendMessageType[] = [
  "session.pending_action_changed",
  "session.state_changed",
];

export type PendingQuestions = {
  bundles: ClarificationPendingBundle[];
  refresh: () => void;
};

/**
 * Every unresolved question of the active workspace, in one list read
 * (GET /api/v1/clarification-pending), re-read on question WS events, on
 * reconnect and once a minute. A failed read keeps the last list.
 */
export function usePendingQuestions(enabled: boolean): PendingQuestions {
  const workspaceId = useAppStore((state) => state.workspaces.activeId);
  const connectionStatus = useAppStore((state) => state.connection.status);
  const [bundles, setBundles] = useState<ClarificationPendingBundle[]>([]);
  const generationRef = useRef(0);

  const read = useCallback(
    (targetWorkspaceId: string | null) => {
      if (!enabled || !targetWorkspaceId) return;
      const generation = ++generationRef.current;
      listPendingClarifications(targetWorkspaceId)
        .then((page) => {
          if (generation === generationRef.current) setBundles(page.bundles);
        })
        .catch(() => undefined);
    },
    [enabled],
  );

  const refresh = useCallback(() => read(workspaceId), [read, workspaceId]);

  useEffect(() => {
    setBundles([]);
    read(workspaceId);
    if (!enabled || !workspaceId) return;
    const interval = window.setInterval(() => read(workspaceId), INBOX_PERIODIC_REFRESH_MS);
    return () => window.clearInterval(interval);
  }, [enabled, workspaceId, read]);

  useInboxWsRefresh({
    enabled,
    workspaceId,
    connectionStatus,
    scopeKey: `ask-toasts|${workspaceId ?? ""}`,
    events: PENDING_QUESTION_EVENTS,
    onEvent: refresh,
    onReconnect: read,
  });

  return { bundles, refresh };
}
