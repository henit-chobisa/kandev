import { useMemo } from "react";
import type { Task } from "@/components/kanban-card-types";
import { workflowAttention, type WorkflowAttention } from "@/lib/kanban/card-meta";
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
  const attention = useMemo(() => workflowAttention(tasks, lastStepId), [tasks, lastStepId]);
  return { lastStepId, attention };
}
