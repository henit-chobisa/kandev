import type { ThinkingBoardUpdate } from "@/lib/types/thinking-board";

type Listener = (update: ThinkingBoardUpdate) => void;

const listeners = new Set<Listener>();

/** Updates are events, not state: a walk that nobody watches is gone. */
export function publishThinkingBoardUpdate(update: ThinkingBoardUpdate) {
  listeners.forEach((listener) => listener(update));
}

export function onThinkingBoardUpdate(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
