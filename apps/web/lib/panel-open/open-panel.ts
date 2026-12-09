import type { StoreApi } from "zustand";
import { registrationIsVisible } from "@/components/task/plugin-task-panel";
import { scrollEditorIfMounted, setPendingCursorPosition } from "@/hooks/file-editor-cursor";
import { pluginRegistry } from "@/lib/plugins/registry";
import type { PluginSessionKind } from "@/lib/plugins/types";
import {
  buildRepoScopedItemId,
  focusPreviewShowingItem,
  openOrFocusBrowserAtUrl,
} from "@/lib/state/dockview-panel-actions";
import { useDockviewStore } from "@/lib/state/dockview-store";
import { pluginPanelId, resolveTaskPanelTitle } from "@/lib/state/layout-manager/plugin-panels";
import type { AppState } from "@/lib/state/store";
import type { PanelOpenRequest } from "@/lib/types/panel-open";
import { getFileName } from "@/lib/utils/file-path";
import { generateUUID } from "@/lib/uuid";
import { usePluginOpenRequests } from "./plugin-open-requests";

type Req<K extends PanelOpenRequest["kind"]> = Extract<PanelOpenRequest, { kind: K }>;

function openFile(state: AppState, req: Req<"file">): void {
  const sessionId = state.tasks.activeSessionId;
  if (!sessionId) return;
  const dock = useDockviewStore.getState();
  if (!dock.api) return;
  const repo = req.repo || undefined;
  if (req.line) {
    setPendingCursorPosition(req.path, req.line, 1, repo, { sessionId, flashLine: true });
  }
  const itemId = buildRepoScopedItemId(req.path, repo);
  if (!focusPreviewShowingItem(dock.api, "file-editor", itemId)) {
    dock.addFileEditorPanel(req.path, getFileName(req.path), { repo, pin: true });
  }
  if (!req.line) return;
  const worktreePath = state.taskSessions.items[sessionId]?.worktree_path ?? null;
  scrollEditorIfMounted(req.path, worktreePath, req.line, 1, { repo, sessionId, flashLine: true });
}

function openDiff(req: Req<"diff">): void {
  const dock = useDockviewStore.getState();
  if (!dock.api) return;
  const repo = req.repo || undefined;
  if (focusPreviewShowingItem(dock.api, "file-diff", buildRepoScopedItemId(req.path, repo))) return;
  dock.addFileDiffPanel(req.path, { repositoryName: repo, pin: true });
}

function openBrowser(req: Req<"browser">): void {
  const { api, centerGroupId } = useDockviewStore.getState();
  if (!api) return;
  openOrFocusBrowserAtUrl(api, centerGroupId, req.url);
}

function pluginSessionKind(state: AppState, sessionId: string | null): PluginSessionKind {
  if (!sessionId) return null;
  return state.taskSessions.items[sessionId]?.is_passthrough ? "passthrough" : "managed";
}

function openPlugin(state: AppState, req: Req<"plugin">): void {
  const dock = useDockviewStore.getState();
  if (!dock.api) return;
  const registration = pluginRegistry.getTaskPanel(req.plugin_id, req.panel);
  if (!registration) return;
  const sessionId = state.tasks.activeSessionId;
  const context = {
    taskId: req.task_id,
    workspaceId:
      state.taskOverview.byId[req.task_id]?.workspaceId ?? state.workspaces.activeId ?? "",
    sessionId,
    sessionKind: pluginSessionKind(state, sessionId),
    presentation: "desktop" as const,
  };
  if (!registrationIsVisible(registration, context)) return;
  usePluginOpenRequests.getState().setRequest(pluginPanelId(req.plugin_id, req.panel), {
    id: generateUUID(),
    params: { ...req.params },
  });
  dock.addPluginPanel(req.plugin_id, req.panel, resolveTaskPanelTitle(registration));
}

/**
 * Opens or focuses the requested panel. Does nothing when the task is no
 * longer the active one or no dock is mounted. Never replaces an owner's tab.
 */
export function openPanelFromAgent(store: StoreApi<AppState>, req: PanelOpenRequest): void {
  const state = store.getState();
  if (state.tasks.activeTaskId !== req.task_id) return;
  switch (req.kind) {
    case "file":
      openFile(state, req);
      return;
    case "diff":
      openDiff(req);
      return;
    case "pr":
      useDockviewStore.getState().addPRPanel(req.pr_key);
      return;
    case "browser":
      openBrowser(req);
      return;
    case "plugin":
      openPlugin(state, req);
  }
}
