import { scrollEditorIfMounted, setPendingCursorPosition } from "@/hooks/file-editor-cursor";
import type { PluginOpenFileRequest, PluginOpenFileResult } from "@/lib/plugins/types";
import { buildRepoScopedItemId, focusPreviewShowingItem } from "@/lib/state/dockview-panel-actions";
import { useDockviewStore } from "@/lib/state/dockview-store";
import type { AppState } from "@/lib/state/store";
import { getFileName } from "@/lib/utils/file-path";

type FileState = Pick<AppState, "tasks" | "taskSessions">;
export type OpenFileArgs = { path: string; line?: number; repo?: string };

/**
 * Opens or focuses a file tab of the active session, with the cursor on
 * `line` when given. False when no session or dock is mounted.
 */
export function openTaskFile(state: FileState, req: OpenFileArgs): boolean {
  const sessionId = state.tasks.activeSessionId;
  if (!sessionId) return false;
  const dock = useDockviewStore.getState();
  if (!dock.api) return false;
  const repo = req.repo || undefined;
  if (req.line) {
    setPendingCursorPosition(req.path, req.line, 1, repo, { sessionId, flashLine: true });
  }
  const itemId = buildRepoScopedItemId(req.path, repo);
  if (!focusPreviewShowingItem(dock.api, "file-editor", itemId)) {
    dock.addFileEditorPanel(req.path, getFileName(req.path), { repo, pin: true });
  }
  if (!req.line) return true;
  const worktreePath = state.taskSessions.items[sessionId]?.worktree_path ?? null;
  scrollEditorIfMounted(req.path, worktreePath, req.line, 1, { repo, sessionId, flashLine: true });
  return true;
}

/**
 * Normalizes plugin input to a path relative to the repository root:
 * not empty, not absolute (POSIX, UNC or drive), no `..` segment; `line`
 * a positive integer. Null when the request is invalid.
 */
export function validOpenFileRequest(req: PluginOpenFileRequest): OpenFileArgs | null {
  if (typeof req?.path !== "string") return null;
  const path = req.path.trim();
  if (path === "" || /^[/\\]/.test(path) || /^[A-Za-z]:/.test(path)) return null;
  if (path.split(/[/\\]/).includes("..")) return null;
  if (req.line !== undefined && !(Number.isInteger(req.line) && req.line >= 1)) return null;
  if (req.repo !== undefined && typeof req.repo !== "string") return null;
  return { path, line: req.line, repo: req.repo || undefined };
}

/** Result shape shared by the desktop dock and the mobile viewer. */
export function openFileResult(opened: boolean): PluginOpenFileResult {
  return { status: opened ? "opened" : "unavailable" };
}
