"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "@/components/state-provider";
import { usePendingQuestions } from "@/hooks/domains/ask-toasts/use-pending-questions";
import { usePresenceHeartbeat } from "@/hooks/use-presence-heartbeat";
import { askToastQueue, hideQuestion, readHiddenQuestions } from "@/lib/ask-toasts/ask-toasts";
import { linkToTask } from "@/lib/links";
import { usePathname, useRouter } from "@/lib/routing/client-router";
import { toast } from "@/lib/toast/sonner";
import type { ClarificationPendingBundle } from "@/lib/api/domains/clarification-pending-api";
import { AskToast } from "./ask-toast";

const AGE_TICK_MS = 30_000;
const NO_IDS: ReadonlySet<string> = new Set();

function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), AGE_TICK_MS);
    return () => window.clearInterval(interval);
  }, []);
  return now;
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  const next = { ...record };
  delete next[key];
  return next;
}

/** ✕ hides a question on this device until it is answered. */
function useHiddenQuestions(bundles: ClarificationPendingBundle[]) {
  const workspaceId = useAppStore((state) => state.workspaces.activeId) ?? "";
  const [hiddenIds, setHiddenIds] = useState<ReadonlySet<string>>(NO_IDS);
  useEffect(() => setHiddenIds(readHiddenQuestions(workspaceId)), [workspaceId]);
  const hide = useCallback(
    (pendingId: string) => setHiddenIds(hideQuestion(workspaceId, pendingId, bundles)),
    [workspaceId, bundles],
  );
  return { hiddenIds, hide };
}

/**
 * The bottom-right stack of questions waiting in other tasks, plus the
 * presence heartbeat that keeps phone pushes quiet while the person is here.
 */
export function AskToastStack() {
  usePresenceHeartbeat();
  const { t } = useTranslation();
  const router = useRouter();
  const pathname = usePathname();
  const now = useNow();
  const { bundles, refresh } = usePendingQuestions(true);
  const { hiddenIds, hide } = useHiddenQuestions(bundles);
  const [sent, setSent] = useState<Record<string, string>>({});
  // Answers already submitted: gone for good, unlike ✕.
  const [doneIds, setDoneIds] = useState<ReadonlySet<string>>(NO_IDS);
  const [expanded, setExpanded] = useState(false);

  const keepIds = useMemo(() => new Set(Object.keys(sent)), [sent]);
  const queue = useMemo(
    () =>
      askToastQueue(bundles, {
        pathname,
        hiddenIds: new Set([...hiddenIds, ...doneIds]),
        keepIds,
      }),
    [bundles, pathname, hiddenIds, doneIds, keepIds],
  );

  const onAnswer = useCallback((pendingId: string, label: string) => {
    setSent((current) => ({ ...current, [pendingId]: label }));
  }, []);
  const onUndo = useCallback((pendingId: string) => {
    setSent((current) => without(current, pendingId));
  }, []);
  const onSubmitted = useCallback(
    (pendingId: string) => {
      setSent((current) => without(current, pendingId));
      setDoneIds((ids) => new Set(ids).add(pendingId));
      refresh();
    },
    [refresh],
  );
  const onFailed = useCallback(
    (bundle: ClarificationPendingBundle) => {
      setDoneIds((ids) => {
        const next = new Set(ids);
        next.delete(bundle.pending_id);
        return next;
      });
      toast.error(t("needsYouInbox:askToastSendFailed", { task: bundle.task_title }));
    },
    [t],
  );
  const onOpen = useCallback(
    (bundle: ClarificationPendingBundle) =>
      router.push(linkToTask(bundle.task_id, { sessionId: bundle.session_id })),
    [router],
  );

  const shown = expanded ? [...queue.older, ...queue.visible] : queue.visible;
  if (shown.length === 0) return null;
  return (
    <div
      role="region"
      aria-label={t("needsYouInbox:askToastRegion")}
      data-testid="ask-toast-stack"
      className="pointer-events-none fixed bottom-4 right-4 z-50 hidden max-h-[calc(100dvh-2rem)] flex-col items-end gap-2.5 overflow-y-auto md:flex"
    >
      {queue.older.length > 0 && (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="pointer-events-auto cursor-pointer rounded-full border border-border bg-popover px-2.5 py-0.5 text-xs text-muted-foreground shadow-sm hover:text-foreground"
          data-testid="ask-toast-more"
        >
          {expanded
            ? t("needsYouInbox:askToastShowFewer")
            : t("needsYouInbox:askToastMoreWaiting", { count: queue.older.length })}
        </button>
      )}
      {shown.map((bundle) => (
        <AskToast
          key={bundle.pending_id}
          bundle={bundle}
          sentAnswer={sent[bundle.pending_id] ?? null}
          now={now}
          onAnswer={onAnswer}
          onUndo={onUndo}
          onSubmitted={onSubmitted}
          onFailed={onFailed}
          onHide={hide}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}
