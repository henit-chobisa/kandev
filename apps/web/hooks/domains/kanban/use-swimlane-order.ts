import { useCallback, useMemo, useState } from "react";
import { getLocalStorage, setLocalStorage } from "@/lib/local-storage";

/** One lane order per workspace, kept across navigation and reloads. */
export function swimlaneOrderKey(workspaceId: string | null): string {
  return `kanban-swimlane-order:${workspaceId ?? "none"}`;
}

function loadLaneOrder(workspaceId: string | null): string[] {
  const stored = getLocalStorage<string[]>(swimlaneOrderKey(workspaceId), []);
  return Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : [];
}

/** Lanes the saved order names come first in that order; any other lane follows in its own order. */
export function applyLaneOrder<T extends { id: string }>(workflows: T[], order: string[]): T[] {
  if (order.length === 0) return workflows;
  const rank = new Map(order.map((id, index) => [id, index]));
  const known = workflows.filter((workflow) => rank.has(workflow.id));
  const unknown = workflows.filter((workflow) => !rank.has(workflow.id));
  known.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
  return known.length === 0 ? workflows : [...known, ...unknown];
}

export function useSwimlaneOrder<T extends { id: string }>(
  workspaceId: string | null,
  workflows: T[],
) {
  const [state, setState] = useState(() => ({ workspaceId, order: loadLaneOrder(workspaceId) }));
  if (state.workspaceId !== workspaceId) {
    setState({ workspaceId, order: loadLaneOrder(workspaceId) });
  }
  const order = state.workspaceId === workspaceId ? state.order : [];
  const orderedWorkflows = useMemo(() => applyLaneOrder(workflows, order), [workflows, order]);
  const saveOrder = useCallback((ids: string[]) => {
    setState((prev) => {
      setLocalStorage(swimlaneOrderKey(prev.workspaceId), ids);
      return { workspaceId: prev.workspaceId, order: ids };
    });
  }, []);
  return { orderedWorkflows, saveOrder };
}
