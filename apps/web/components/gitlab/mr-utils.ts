import { normalizeGitLabOrigin } from "@/lib/gitlab-identity";
import type { TaskMR } from "@/lib/types/gitlab";

type MRKeyInput = Pick<TaskMR, "host" | "project_path" | "mr_iid">;

/** Stable key for one merge request on one GitLab origin. */
export function mrTaskKey(mr: MRKeyInput): string {
  return `${normalizeGitLabOrigin(mr.host)}|${mr.project_path}|${mr.mr_iid}`;
}
