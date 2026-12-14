"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Message } from "@/lib/types/http";
import type { RenderItem } from "@/hooks/use-processed-messages";
import { useTask } from "@/hooks/use-task";
import { useLeadWaitingOnCards } from "@/hooks/domains/kanban/use-lead-waiting-on-cards";
import { getItemKey } from "../message-list-shared";
import {
  firstItemAfter,
  leadNotesOf,
  liveActivityOf,
  readLastSeen,
  timeOf,
  writeLastSeen,
  type LeadChatContextValue,
  type LeadNote,
} from "./lead-chat-context";
import { LeadLiveLine, LeadQuickReplies, type LeadLiveState } from "./lead-chat-parts";
import type { LeadChatInfo } from "./use-lead-chat";
import { leadChatParts, type LeadQuickReply } from "@/lib/tasks/lead-chat";

/**
 * The composer column; the transcript uses the same one (message-list-native).
 * The transcript's scroll box keeps an 8px scrollbar gutter on each edge, so
 * this box is 16px wider and 8px more padded: both contents are 760px wide,
 * or the same narrower width in a narrow panel.
 */
const LEAD_COMPOSER_COLUMN = "mx-auto box-border w-full max-w-[1288px] px-9 pb-4 pt-2";

type LeadFooter = {
  /** The quick replies, in the composer box's tool row. */
  tools: ReactNode;
  /** The live line, in the composer box's bottom strip. */
  live: ReactNode;
  /** Undefined keeps the composer's own placeholder. */
  placeholder: string | undefined;
  surfaceClassName: string;
};

/**
 * The time this person last looked at the task, frozen for the visit, while
 * the stored value keeps moving forward as they read. localStorage only.
 */
function useLastSeenForVisit(taskId: string | null, newest: number | null, visible: boolean) {
  const [visit, setVisit] = useState<{ taskId: string | null; since: number | null }>({
    taskId: null,
    since: null,
  });
  // Read once per task, before this visit's first write (a ref, so a
  // re-run effect does not read back the value this visit just wrote).
  const readFor = useRef<string | null>(null);
  useEffect(() => {
    if (!taskId || readFor.current === taskId) return;
    readFor.current = taskId;
    setVisit({ taskId, since: readLastSeen(taskId) });
  }, [taskId]);
  useEffect(() => {
    if (!taskId || !visible) return;
    writeLastSeen(taskId, Math.max(newest ?? 0, Date.now()));
    return () => writeLastSeen(taskId, Date.now());
  }, [taskId, newest, visible]);
  return visit.taskId === taskId ? visit.since : null;
}

const NO_TASK = { id: "", title: "", workflowStepId: "" };
const EMPTY_NOTES: ReadonlyMap<string, LeadNote> = new Map();
const NO_CARD_STATES: LeadChatContextValue["cardStates"] = new Map();

function sameNotes(a: ReadonlyMap<string, LeadNote>, b: ReadonlyMap<string, LeadNote>) {
  if (a.size !== b.size) return false;
  for (const [id, note] of a) {
    const other = b.get(id);
    if (
      !other ||
      other.from !== note.from ||
      other.verb !== note.verb ||
      other.title !== note.title
    )
      return false;
  }
  return true;
}

/** Keeps the same map while its contents do not change, so streaming does not
 * re-render every message that reads the lead chat context. */
function useStableNotes(next: ReadonlyMap<string, LeadNote>): ReadonlyMap<string, LeadNote> {
  const ref = useRef(next);
  if (ref.current !== next && !sameNotes(ref.current, next)) ref.current = next;
  return ref.current;
}

/** Everything a task's chat adds around the transcript; inert until the task is loaded. */
export function useLeadChatPanel({
  info,
  messages,
  items,
  hiddenItemKey,
  isWorking,
  isVisible,
  sendText,
}: {
  info: LeadChatInfo | null;
  messages: Message[];
  items: RenderItem[];
  hiddenItemKey: string | null;
  isWorking: boolean;
  isVisible: boolean;
  sendText: (text: string) => void;
}): {
  context: LeadChatContextValue | null;
  newSinceItemKey: string | null;
  footer: LeadFooter | null;
} {
  const { t } = useTranslation("chat");
  const taskId = info?.taskId ?? null;
  const task = useTask(taskId, false);
  const waitingOnCards = useLeadWaitingOnCards(
    (task ?? NO_TASK) as Parameters<typeof useLeadWaitingOnCards>[0],
    info?.directCards,
  );
  const parentTaskId = info?.parentTaskId ?? null;
  const notes = useStableNotes(info ? leadNotesOf(messages, parentTaskId) : EMPTY_NOTES);
  const kind = info?.kind ?? null;
  const cardTitlePrefix = info?.cardTitlePrefix ?? "";
  const cardStates = info?.cardStates ?? NO_CARD_STATES;
  const context = useMemo<LeadChatContextValue | null>(
    () => (kind && taskId ? { kind, taskId, notes, sendText, cardTitlePrefix, cardStates } : null),
    [kind, taskId, notes, sendText, cardTitlePrefix, cardStates],
  );

  const newest = timeOf(messages.at(-1)?.created_at);
  const since = useLastSeenForVisit(taskId, newest, isVisible && Boolean(info));
  const visibleItems = useMemo(
    () => items.filter((item) => getItemKey(item) !== hiddenItemKey),
    [items, hiddenItemKey],
  );
  const newSinceItemKey = info ? firstItemAfter(visibleItems, since, getItemKey) : null;

  let live: LeadLiveState = null;
  if (info && isWorking) live = { kind: "running", ...liveActivityOf(messages) };
  else if (info?.kind === "lead" && waitingOnCards)
    live = { kind: "waiting", cards: waitingOnCards };

  const parts = info ? leadChatParts(info.kind, info.blocksCount) : null;
  const quickReply: Record<LeadQuickReply, string> = {
    done: t("chat:leadChatQuickDone"),
    status: t("chat:leadChatQuickStatus"),
    pause: t("chat:leadChatQuickPause"),
    looksGood: t("chat:leadChatQuickLooksGood"),
    askLead: t("chat:leadChatQuickAskLead"),
    diff: t("chat:leadChatQuickDiff"),
  };
  const placeholder = {
    lead: t("chat:leadChatPlaceholderLead"),
    card: t("chat:leadChatPlaceholderCard"),
  };
  const footer: LeadFooter | null = parts
    ? {
        tools: isWorking ? null : (
          <LeadQuickReplies
            replies={parts.quickReplies.map((reply) => quickReply[reply])}
            onSend={sendText}
          />
        ),
        live: <LeadLiveLine state={live} />,
        placeholder: parts.placeholder ? placeholder[parts.placeholder] : undefined,
        surfaceClassName: LEAD_COMPOSER_COLUMN,
      }
    : null;
  return { context, newSinceItemKey, footer };
}
