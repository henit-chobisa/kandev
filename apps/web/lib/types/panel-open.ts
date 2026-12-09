import type { BackendMessage } from "./backend-message";

/** One agent request to open or focus a panel on the task page. */
export type PanelOpenRequest =
  | { task_id: string; kind: "file"; path: string; line?: number; repo?: string }
  | { task_id: string; kind: "diff"; path: string; repo?: string }
  | { task_id: string; kind: "pr"; pr_key: string }
  | { task_id: string; kind: "browser"; url: string }
  | {
      task_id: string;
      kind: "plugin";
      plugin_id: string;
      panel: string;
      params?: Record<string, string>;
    };

/** Server-to-client only; folded into BackendMessageMap. */
export type PanelOpenBackendMessageMap = {
  "task.panel.open": BackendMessage<"task.panel.open", PanelOpenRequest>;
};
