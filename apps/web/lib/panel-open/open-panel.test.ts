import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DockviewApi } from "dockview-react";
import type { StoreApi } from "zustand";
import { pluginRegistry } from "@/lib/plugins/registry";
import type { PluginTaskPanelRegistration } from "@/lib/plugins/registry-registration-types";
import { makeApi } from "@/lib/state/dockview-panel-actions.test-utils";
import { useDockviewStore } from "@/lib/state/dockview-store";
import { CENTER_GROUP } from "@/lib/state/layout-manager";
import type { AppState } from "@/lib/state/store";
import type { PanelOpenRequest } from "@/lib/types/panel-open";
import { openPanelFromAgent } from "./open-panel";
import { usePluginOpenRequests } from "./plugin-open-requests";

const TASK_ID = "task-1";
const URL_A = "http://127.0.0.1:3000/a";
const PLUGIN_ID = "docs-plugin";
const PREVIEW_ID = "preview:file-editor";
const PLUGIN_PANEL_ID = `plugin:${PLUGIN_ID}:documents`;

const store = {
  getState: () =>
    ({
      tasks: { activeTaskId: TASK_ID, activeSessionId: "s-1" },
      taskSessions: { items: {} },
      taskOverview: { byId: {} },
      workspaces: { activeId: "ws-1" },
    }) as unknown as AppState,
} as StoreApi<AppState>;

let api: DockviewApi;

function addPanel(id: string, component: string, params: Record<string, unknown>): void {
  api.addPanel({ id, component, title: id, params });
}

type OpenArgs = PanelOpenRequest extends infer R
  ? R extends PanelOpenRequest
    ? Omit<R, "task_id">
    : never
  : never;

function open(req: OpenArgs): void {
  openPanelFromAgent(store, { task_id: TASK_ID, ...req } as PanelOpenRequest);
}

function mockPanel(visible?: () => boolean): void {
  vi.spyOn(pluginRegistry, "getTaskPanel").mockReturnValue({
    pluginId: PLUGIN_ID,
    id: "documents",
    title: "Documents",
    Component: () => null,
    visible,
  } as unknown as PluginTaskPanelRegistration);
}

describe("openPanelFromAgent", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    api = makeApi();
    useDockviewStore.setState({ api, centerGroupId: CENTER_GROUP });
    usePluginOpenRequests.setState({ byPanelId: {} });
  });

  it("browser at the same URL focuses that tab", () => {
    addPanel("browser:one", "browser", { url: URL_A });
    addPanel("chat", "chat", {});
    open({ kind: "browser", url: URL_A });
    expect(api.panels).toHaveLength(2);
    expect(api.activePanel?.id).toBe("browser:one");
  });

  it("browser at another URL adds a tab and keeps the open one", () => {
    addPanel("browser:one", "browser", { url: URL_A });
    open({ kind: "browser", url: "http://127.0.0.1:3000/b" });
    const browsers = api.panels.filter((panel) => panel.api.component === "browser");
    expect(browsers.map((panel) => panel.params?.url)).toEqual([URL_A, "http://127.0.0.1:3000/b"]);
  });

  it("browser with a non-http URL does nothing", () => {
    open({ kind: "browser", url: "javascript:alert(1)" });
    expect(api.panels).toHaveLength(0);
  });

  it("file open with a preview of another file does not replace it", () => {
    addPanel(PREVIEW_ID, "file-editor", { path: "b.ts", previewItemId: "b.ts" });
    open({ kind: "file", path: "a.ts" });
    expect(api.getPanel(PREVIEW_ID)?.params?.previewItemId).toBe("b.ts");
    expect(api.activePanel?.id).toBe("file:a.ts");
  });

  it("file shown in the preview is focused, no new tab", () => {
    addPanel(PREVIEW_ID, "file-editor", { path: "a.ts", previewItemId: "a.ts" });
    addPanel("chat", "chat", {});
    open({ kind: "file", path: "a.ts" });
    expect(api.panels).toHaveLength(2);
    expect(api.activePanel?.id).toBe(PREVIEW_ID);
  });

  it("plugin params reach an open panel with a new id each time", () => {
    mockPanel();
    addPanel(PLUGIN_PANEL_ID, "plugin-panel", { pluginId: PLUGIN_ID, panelKey: "documents" });
    const req = { kind: "plugin", plugin_id: PLUGIN_ID, panel: "documents" } as const;
    open({ ...req, params: { file: "a.md" } });
    const first = usePluginOpenRequests.getState().byPanelId[PLUGIN_PANEL_ID];
    open({ ...req, params: { file: "a.md" } });
    const second = usePluginOpenRequests.getState().byPanelId[PLUGIN_PANEL_ID];
    expect(second.params).toEqual({ file: "a.md" });
    expect(second.id).not.toBe(first.id);
    expect(api.panels).toHaveLength(1);
    expect(api.getPanel(PLUGIN_PANEL_ID)?.params).not.toHaveProperty("file");
  });

  it("plugin hidden by visible() does nothing", () => {
    mockPanel(() => false);
    open({ kind: "plugin", plugin_id: PLUGIN_ID, panel: "documents" });
    expect(api.panels).toHaveLength(0);
    expect(usePluginOpenRequests.getState().byPanelId).toEqual({});
  });
});
