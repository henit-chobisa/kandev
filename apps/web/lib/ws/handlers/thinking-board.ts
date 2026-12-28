import { publishThinkingBoardUpdate } from "@/lib/thinking-board/updates";
import type { WsHandlers } from "@/lib/ws/handlers/types";

export function registerThinkingBoardHandlers(): WsHandlers {
  return {
    "task.thinking_board.changed": (message) => publishThinkingBoardUpdate(message.payload),
  };
}
