import type { StoreApi } from "zustand";
import { openPanelFromAgent } from "@/lib/panel-open/open-panel";
import { installTypingHold, scheduleAfterTyping } from "@/lib/panel-open/typing-hold";
import type { AppState } from "@/lib/state/store";
import type { WsHandlers } from "@/lib/ws/handlers/types";

export function registerTaskPanelOpenHandlers(store: StoreApi<AppState>): WsHandlers {
  installTypingHold();
  return {
    "task.panel.open": (message) => {
      const req = message.payload;
      if (store.getState().tasks.activeTaskId !== req.task_id) return;
      scheduleAfterTyping(() => openPanelFromAgent(store, req));
    },
  };
}
