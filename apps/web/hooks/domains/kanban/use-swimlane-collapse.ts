import { useCallback, useState } from "react";
import { getLocalStorage, setLocalStorage } from "@/lib/local-storage";

type CollapseRecord = Record<string, boolean>;

/** One collapse record per workspace, kept across navigation and reloads. */
export function swimlaneCollapseKey(workspaceId: string | null): string {
  return `kanban-swimlane-collapse:${workspaceId ?? "none"}`;
}

function loadCollapseState(workspaceId: string | null): CollapseRecord {
  const stored = getLocalStorage<CollapseRecord>(swimlaneCollapseKey(workspaceId), {});
  return typeof stored === "object" && stored !== null && !Array.isArray(stored) ? stored : {};
}

export function useSwimlaneCollapse(workspaceId: string | null) {
  const [state, setState] = useState(() => ({
    workspaceId,
    collapsed: loadCollapseState(workspaceId),
  }));
  if (state.workspaceId !== workspaceId) {
    setState({ workspaceId, collapsed: loadCollapseState(workspaceId) });
  }
  const collapsed = state.workspaceId === workspaceId ? state.collapsed : {};

  const isCollapsed = useCallback(
    (workflowId: string) => collapsed[workflowId] ?? false,
    [collapsed],
  );

  const toggleCollapse = useCallback((workflowId: string) => {
    setState((prev) => {
      const next = { ...prev.collapsed, [workflowId]: !prev.collapsed[workflowId] };
      setLocalStorage(swimlaneCollapseKey(prev.workspaceId), next);
      return { workspaceId: prev.workspaceId, collapsed: next };
    });
  }, []);

  return { isCollapsed, toggleCollapse };
}
