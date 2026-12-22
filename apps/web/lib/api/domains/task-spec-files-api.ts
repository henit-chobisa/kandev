import { fetchJson, type ApiRequestOptions } from "../client";

export type TaskSpecFile = { name: string; content: string };

/** Spec files (core.md, T1.md..TN.md) of the folder the task's description names. */
export async function getTaskSpecFiles(taskId: string, options?: ApiRequestOptions) {
  return fetchJson<{ folder: string; files: TaskSpecFile[] }>(
    `/api/v1/tasks/${taskId}/spec-files`,
    options,
  );
}
