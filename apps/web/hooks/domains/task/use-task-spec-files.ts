import { useEffect, useState } from "react";
import { getTaskSpecFiles, type TaskSpecFile } from "@/lib/api";

export type TaskSpecFiles = { folder: string; files: TaskSpecFile[] };

const EMPTY: TaskSpecFiles = { folder: "", files: [] };

/**
 * The spec folder a task's description names ("Spec: <path>") and its
 * core.md / T<n>.md files. Empty while loading, on error, and for a task
 * with no spec folder, so the Todos tab keeps its flat list.
 */
export function useTaskSpecFiles(taskId: string | null): TaskSpecFiles {
  const [result, setResult] = useState<{ taskId: string | null; value: TaskSpecFiles }>({
    taskId: null,
    value: EMPTY,
  });
  useEffect(() => {
    if (!taskId) return;
    let cancelled = false;
    getTaskSpecFiles(taskId)
      .then((value) => {
        if (!cancelled) setResult({ taskId, value: { folder: value.folder, files: value.files ?? [] } });
      })
      .catch(() => {
        if (!cancelled) setResult({ taskId, value: EMPTY });
      });
    return () => {
      cancelled = true;
    };
  }, [taskId]);
  return result.taskId === taskId ? result.value : EMPTY;
}
