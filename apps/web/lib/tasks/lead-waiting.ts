/**
 * A lead task ends its turn on purpose after starting its child tasks, then
 * waits to be woken. That is not "Needs you": it is waiting on its cards.
 * This is the one place that decides it, for the sidebar row and the board
 * card alike.
 */
export type LeadWaitingTask = {
  sessionState?: string | null;
  foregroundActivity?: string | null;
  hasPendingClarification?: boolean;
  hasPendingPermission?: boolean;
};

export type LeadWaitingChild = {
  state?: string | null;
  isArchived?: boolean;
};

const TERMINAL_STATES = new Set(["COMPLETED", "FAILED", "CANCELLED"]);
const RUNNING_SESSION_STATES = new Set(["RUNNING", "STARTING"]);

/**
 * The number of live child tasks the lead waits on, or null when the task
 * should keep its usual presentation: it asks the owner something, it is
 * running a turn, or no child is live (not terminal and not archived).
 */
export function leadWaitingOnCards(
  task: LeadWaitingTask,
  children: readonly LeadWaitingChild[] | null | undefined,
): number | null {
  if (task.hasPendingClarification || task.hasPendingPermission) return null;
  if (task.foregroundActivity === "generating") return null;
  if (task.sessionState && RUNNING_SESSION_STATES.has(task.sessionState)) return null;
  let live = 0;
  for (const child of children ?? []) {
    if (child.isArchived) continue;
    if (child.state && TERMINAL_STATES.has(child.state)) continue;
    live += 1;
  }
  return live > 0 ? live : null;
}
