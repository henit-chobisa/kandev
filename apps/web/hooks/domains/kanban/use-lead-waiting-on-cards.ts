import { useAppStore } from "@/components/state-provider";
import { cardLeadWaitingOnCards } from "@/lib/kanban/card-meta";
import type { KanbanState } from "@/lib/state/slices";
import type { Task } from "@/components/kanban-card-types";

type StoreTask = KanbanState["tasks"][number];
type Snapshots = Record<string, { tasks: KanbanState["tasks"] }>;

/**
 * Loaded child tasks by parent id, from the active board and every loaded
 * workflow snapshot (a child may sit on another workflow). Each task once.
 */
export function loadedChildrenByParentId(
  active: readonly StoreTask[],
  snapshots: Snapshots,
): Map<string, StoreTask[]> {
  const seen = new Set<string>();
  const byParent = new Map<string, StoreTask[]>();
  const add = (task: StoreTask) => {
    if (!task.parentTaskId || seen.has(task.id)) return;
    seen.add(task.id);
    const list = byParent.get(task.parentTaskId);
    if (list) list.push(task);
    else byParent.set(task.parentTaskId, [task]);
  };
  active.forEach(add);
  for (const snapshot of Object.values(snapshots)) snapshot.tasks.forEach(add);
  return byParent;
}

/** Loaded child tasks of one parent, from the active board and every snapshot. */
function loadedChildrenOf(
  parentId: string,
  active: readonly StoreTask[],
  snapshots: Snapshots,
): StoreTask[] {
  const seen = new Set<string>();
  const children: StoreTask[] = [];
  const add = (task: StoreTask) => {
    if (task.parentTaskId !== parentId || seen.has(task.id)) return;
    seen.add(task.id);
    children.push(task);
  };
  active.forEach(add);
  for (const snapshot of Object.values(snapshots)) snapshot.tasks.forEach(add);
  return children;
}

/** The board card's "Waiting on N cards" count, or null (lib/tasks/lead-waiting). */
export function useLeadWaitingOnCards(task: Task): number | null {
  return useAppStore((s) =>
    cardLeadWaitingOnCards(
      task,
      loadedChildrenOf(task.id, s.kanban.tasks, s.kanbanMulti.snapshots),
    ),
  );
}
