import type { BackendMessage } from "./backend-message";

/** Boards by id. Only the board page looks inside them. */
export type ThinkingBoards = Record<string, unknown>;

export type ThinkingBoardStep = { board: string; say: string };

/** One change by the agent: a drawing (`boards`) or a walk (`steps`). */
export type ThinkingBoardUpdate = {
  task_id: string;
  boards?: ThinkingBoards;
  wiped?: boolean;
  steps?: ThinkingBoardStep[];
};

export type ThinkingBoardBackendMessageMap = {
  "task.thinking_board.changed": BackendMessage<"task.thinking_board.changed", ThinkingBoardUpdate>;
};
