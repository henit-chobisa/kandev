import { useEffect, useMemo, useState } from "react";
import { useAppStore } from "@/components/state-provider";
import { useTask } from "@/hooks/use-task";
import { leadChatKind, type LeadChatKind } from "@/lib/tasks/lead-chat";
import type { AppState } from "@/lib/state/store";
import type { Message } from "@/lib/types/http";
import { getTaskGraph } from "@/lib/api/domains/task-graph-api";
import { sharedTitlePrefix } from "@/lib/kanban/title-prefix";
import { listTaskSessionMessages } from "@/lib/api/domains/session-api";
import { getWebSocketClient } from "@/lib/ws/connection";
import type { LeadWaitingChild } from "@/lib/tasks/lead-waiting";

export type LeadChatInfo = {
  kind: LeadChatKind;
  taskId: string;
  title: string;
  description: string;
  parentTaskId: string | null;
  parentTitle: string | null;
  stepName: string | null;
  childCount: number;
  blocksCount: number;
  /** The "Group: " prefix every card under the lead shares; "" when none. */
  cardTitlePrefix: string;
  /** The lead's cards as the task graph last read them, by task id. */
  cardStates: ReadonlyMap<string, LeadCardState>;
  /** The lead's direct cards (task graph): what "Waiting on N cards" counts when the store lacks them. */
  directCards: readonly LeadGraphChild[];
};

/** A direct card of the lead as the task graph reports it. */
export type LeadGraphChild = LeadWaitingChild & { id: string };

/** A card's state as the task graph reports it (task state, blocked, failed chain). */
export type LeadCardState = { state: string; blocked: boolean; failed: boolean };

const NO_CARDS: ReadonlyMap<string, LeadCardState> = new Map();
const NO_DIRECT: readonly LeadGraphChild[] = [];
const CARD_EVENT_DEBOUNCE_MS = 500;

/**
 * A counter that moves (debounced) when a task event names one of the lead's
 * cards or a new card under the lead, so the task graph is read again even
 * when the cards' boards are not loaded in the store.
 */
function useCardEventTick(leadId: string | null, cardIds: ReadonlySet<string>): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!leadId) return;
    const client = getWebSocketClient();
    if (!client) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onEvent = (message: { payload: { task_id?: string; parent_id?: string | null } }) => {
      const { task_id: id, parent_id: parentId } = message.payload;
      if (parentId !== leadId && !(id && cardIds.has(id))) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setTick((value) => value + 1), CARD_EVENT_DEBOUNCE_MS);
    };
    const offs = [
      client.on("task.created", onEvent),
      client.on("task.updated", onEvent),
      client.on("task.state_changed", onEvent),
      client.on("task.deleted", onEvent),
    ];
    return () => {
      if (timer) clearTimeout(timer);
      offs.forEach((off) => off());
    };
  }, [leadId, cardIds]);
  return tick;
}

function allLoadedTasks(state: AppState) {
  const lists = [state.kanban.tasks];
  for (const snapshot of Object.values(state.kanbanMulti.snapshots)) lists.push(snapshot.tasks);
  return lists;
}

/** Loaded child tasks of `taskId`, counted once each across the board and every snapshot. */
function selectChildCount(state: AppState, taskId: string | null): number {
  if (!taskId) return 0;
  const seen = new Set<string>();
  for (const list of allLoadedTasks(state)) {
    for (const task of list) if (task.parentTaskId === taskId) seen.add(task.id);
  }
  return seen.size;
}

function selectTaskTitle(state: AppState, taskId: string | null): string | null {
  if (!taskId) return null;
  for (const list of allLoadedTasks(state)) {
    const found = list.find((task) => task.id === taskId);
    if (found) return found.title;
  }
  return null;
}

function selectWorkflowName(state: AppState, workflowId: string | null | undefined) {
  if (!workflowId) return null;
  const workflow = state.workflows.items.find((item) => item.id === workflowId);
  if (workflow) return workflow.name;
  return state.kanbanMulti.snapshots[workflowId]?.workflowName ?? null;
}

function selectStepName(state: AppState, stepId: string | null | undefined): string | null {
  if (!stepId) return null;
  const fromBoard = state.kanban.steps.find((step) => step.id === stepId);
  if (fromBoard) return fromBoard.title;
  for (const snapshot of Object.values(state.kanbanMulti.snapshots)) {
    const step = snapshot.steps.find((item) => item.id === stepId);
    if (step) return step.title;
  }
  return null;
}

/** The display name of the session's current model, or null before it is known. */
export function useSessionModelName(sessionId: string | null): string | null {
  return useAppStore((state) => {
    if (!sessionId) return null;
    const entry = state.sessionModels.bySessionId[sessionId];
    if (!entry?.currentModelId) return null;
    const model = entry.models.find((item) => item.modelId === entry.currentModelId);
    return model?.name || entry.currentModelId;
  });
}

/**
 * Whether this task reads as a lead or an autopilot card (lib/tasks/lead-chat),
 * or null for every other task. The one check both the header and the chat
 * restyle use.
 */
export function useLeadChatKind(taskId: string | null | undefined): LeadChatKind | null {
  const task = useTask(taskId ?? null, false);
  const childCount = useAppStore((state) => selectChildCount(state, taskId ?? null));
  const workflowName = useAppStore((state) => selectWorkflowName(state, task?.workflowId));
  if (!task) return null;
  return leadChatKind({ autopilot: task.autopilot, childCount, workflowName });
}

/**
 * The lead's child cards as the server counts them (the task graph, every
 * live descendant), so the header agrees with the sidebar's count even when
 * the children's boards are not loaded, and the "Group: " prefix its direct
 * cards all share (dropped when the chat names them). `loaded` re-reads when
 * the store's own count changes (a card was added or finished).
 */
function useServerChildren(leadId: string | null, loaded: number) {
  const [children, setChildren] = useState<{
    leadId: string;
    count: number;
    prefix: string;
    cards: ReadonlyMap<string, LeadCardState>;
    direct: readonly LeadGraphChild[];
  } | null>(null);
  const current = children?.leadId === leadId ? children : null;
  const cardIds = useMemo(() => new Set(current?.cards.keys() ?? []), [current?.cards]);
  const tick = useCardEventTick(leadId, cardIds);
  useEffect(() => {
    if (!leadId) return;
    let cancelled = false;
    getTaskGraph(leadId, "subtasks")
      .then((graph) => {
        if (cancelled) return;
        const live = graph.nodes.filter(
          (node) => node.role === "member" && node.depth > 0 && !node.archived,
        );
        const prefix = sharedTitlePrefix(
          live.filter((node) => node.depth === 1).map((node) => node.title),
        );
        const cards = new Map<string, LeadCardState>(
          live.map((node) => [
            node.id,
            { state: node.state, blocked: node.blocked, failed: node.blocked_reason === "failed" },
          ]),
        );
        const direct = live
          .filter((node) => node.depth === 1)
          .map((node) => ({ id: node.id, state: node.state, isArchived: node.archived }));
        setChildren({ leadId, count: live.length, prefix, cards, direct });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [leadId, loaded, tick]);
  return current;
}

/**
 * The session's first prompt (the step's full instructions and the owner's
 * attachments). Long sessions load newest first, so it is read on its own
 * rather than waiting for the oldest page.
 */
export function useSessionFirstMessage(sessionId: string | null, enabled: boolean): Message | null {
  const [first, setFirst] = useState<{ sessionId: string; message: Message | null } | null>(null);
  useEffect(() => {
    if (!sessionId || !enabled) return;
    let cancelled = false;
    listTaskSessionMessages(sessionId, { limit: 1, sort: "asc" })
      .then((page) => {
        if (!cancelled) setFirst({ sessionId, message: page.messages[0] ?? null });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sessionId, enabled]);
  return first?.sessionId === sessionId ? first.message : null;
}

/** Everything the issue header shows, or null when the task is not a lead/autopilot task. */
export function useLeadChatInfo(taskId: string | null | undefined): LeadChatInfo | null {
  const task = useTask(taskId ?? null, false);
  const kind = useLeadChatKind(taskId);
  const childCount = useAppStore((state) => selectChildCount(state, taskId ?? null));
  const parentTitle = useAppStore((state) => selectTaskTitle(state, task?.parentTaskId ?? null));
  const stepName = useAppStore((state) => selectStepName(state, task?.workflowStepId));
  // The lead whose cards this chat names: the task itself, or an autopilot card's parent.
  const leadId = kind === "lead" ? (task?.id ?? null) : (task?.parentTaskId ?? null);
  const serverChildren = useServerChildren(kind ? leadId : null, childCount);
  const cards = Math.max(childCount, kind === "lead" ? (serverChildren?.count ?? 0) : 0);
  const cardTitlePrefix = serverChildren?.prefix ?? "";
  const cardStates = serverChildren?.cards ?? NO_CARDS;
  const directCards = (kind === "lead" ? serverChildren?.direct : null) ?? NO_DIRECT;
  return useMemo(() => {
    if (!task || !kind) return null;
    return {
      kind,
      taskId: task.id,
      title: task.title,
      description: task.description ?? "",
      parentTaskId: task.parentTaskId ?? null,
      parentTitle,
      stepName,
      childCount: cards,
      blocksCount: task.blocks?.length ?? 0,
      cardTitlePrefix,
      cardStates,
      directCards,
    };
  }, [task, kind, parentTitle, stepName, cards, cardTitlePrefix, cardStates, directCards]);
}
