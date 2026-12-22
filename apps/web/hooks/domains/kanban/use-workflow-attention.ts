import { useMemo } from "react";
import type { Task } from "@/components/kanban-card-types";
import { useAppStore } from "@/components/state-provider";
import { loadedChildrenByParentId } from "@/hooks/domains/kanban/use-lead-waiting-on-cards";
import {
  cardLeadWaitingOnCards,
  workflowAttention,
  type WorkflowAttention,
} from "@/lib/kanban/card-meta";
import { sortWorkflowStepsByPosition } from "@/lib/kanban/workflow-step-order";

/** The last step comes from every workflow step, never from the visible subset. */
export function useWorkflowAttention(
  snapshotSteps: Array<{ id: string; position: number }>,
  tasks: readonly Task[],
): { lastStepId: string | null; attention: WorkflowAttention | null } {
  const lastStepId = useMemo(() => {
    const sorted = sortWorkflowStepsByPosition(snapshotSteps);
    return sorted[sorted.length - 1]?.id ?? null;
  }, [snapshotSteps]);
  const activeTasks = useAppStore((s) => s.kanban.tasks);
  const snapshots = useAppStore((s) => s.kanbanMulti.snapshots);
  const childrenByParent = useMemo(
    () => loadedChildrenByParentId(activeTasks, snapshots),
    [activeTasks, snapshots],
  );
  // A lead waiting on its cards is not counted as needing you.
  const attention = useMemo(
    () =>
      workflowAttention(tasks, lastStepId, (task) =>
        cardLeadWaitingOnCards(task, childrenByParent.get(task.id)),
      ),
    [tasks, lastStepId, childrenByParent],
  );
  return { lastStepId, attention };
}
