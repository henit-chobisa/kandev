import { fetchJson, type ApiRequestOptions } from "../client";
import type { ClarificationInboxBundle } from "@/lib/types/clarification-inbox";

// Mirrors apps/backend/internal/clarification/pending_handlers.go's
// pendingListResponse: every unresolved question bundle of a workspace.
export type ClarificationPendingBundle = ClarificationInboxBundle & {
  /** Title of the workflow step the task sits in; absent when unknown. */
  workflow_step_name?: string;
};

export type ClarificationPendingPage = {
  bundles: ClarificationPendingBundle[];
};

export function listPendingClarifications(
  workspaceId: string,
  options?: ApiRequestOptions,
): Promise<ClarificationPendingPage> {
  return fetchJson<ClarificationPendingPage>(
    `/api/v1/clarification-pending?workspace_id=${encodeURIComponent(workspaceId)}`,
    options,
  );
}
