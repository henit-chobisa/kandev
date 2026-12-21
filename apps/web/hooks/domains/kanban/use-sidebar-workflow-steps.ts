import { useEffect, useMemo, useRef, useState } from "react";
import { useAppStoreApi } from "@/components/state-provider";
import { readJourneyWorkflowSteps } from "@/hooks/journey-metadata-resources";
import { workflowStepToState } from "@/lib/ssr/mapper";
import type { AggregatedSidebarTasks } from "@/components/task/task-session-sidebar-aggregate";

type StepsByWorkflowId = AggregatedSidebarTasks["stepsByWorkflowId"];
type Fetched = { workspaceId: string | null; steps: StepsByWorkflowId };

const NO_STEPS: StepsByWorkflowId = {};

/**
 * Fills in the steps of every workflow a sidebar row belongs to. The task page
 * holds only the open task's workflow, so a subtask on another workflow would
 * otherwise have no steps. Loaded board steps win; fetched steps are kept so a
 * row keeps its step track when the open task changes.
 */
export function useSidebarWorkflowSteps(
  workspaceId: string | null,
  workflowIds: readonly string[],
  loaded: StepsByWorkflowId,
): StepsByWorkflowId {
  const store = useAppStoreApi();
  const [fetched, setFetched] = useState<Fetched>({ workspaceId, steps: {} });
  const requested = useRef({ workspaceId, ids: new Set<string>() });
  const known = fetched.workspaceId === workspaceId ? fetched.steps : NO_STEPS;
  const missingKey = workflowIds
    .filter((id) => !loaded[id]?.length && !known[id])
    .sort()
    .join(",");

  useEffect(() => {
    if (!missingKey) return;
    if (requested.current.workspaceId !== workspaceId) {
      requested.current = { workspaceId, ids: new Set() };
    }
    const asked = requested.current.ids;
    for (const workflowId of missingKey.split(",")) {
      if (asked.has(workflowId)) continue;
      asked.add(workflowId);
      void readJourneyWorkflowSteps(store, workflowId)
        .then((response) => {
          if (requested.current.workspaceId !== workspaceId) return;
          const steps = response.steps
            .map(workflowStepToState)
            .sort((a, b) => a.position - b.position);
          setFetched((current) => ({
            workspaceId,
            steps: {
              ...(current.workspaceId === workspaceId ? current.steps : NO_STEPS),
              [workflowId]: steps,
            },
          }));
        })
        .catch(() => asked.delete(workflowId));
    }
  }, [missingKey, store, workspaceId]);

  return useMemo(() => {
    const extra = Object.entries(known).filter(
      ([id, steps]) => steps.length > 0 && !loaded[id]?.length,
    );
    return extra.length > 0 ? { ...loaded, ...Object.fromEntries(extra) } : loaded;
  }, [known, loaded]);
}
