import { isTaskDetailPath } from "@/lib/links";
import { getLocalStorage, setLocalStorage } from "@/lib/local-storage";
import type { ClarificationInboxBundle } from "@/lib/types/clarification-inbox";
import type { ClarificationQuestion, ClarificationRequestMetadata } from "@/lib/types/http";

/** Toasts shown at once; older questions wait behind the "+N more" chip. */
export const ASK_TOAST_MAX_VISIBLE = 2;
/** How long "Sent" offers Undo before the answer is really submitted. */
export const ASK_TOAST_UNDO_MS = 2_500;
/** Two options this short, with no descriptions, sit side by side. */
const SHORT_CHOICE_MAX_LABEL = 24;
/** Questions hidden with ✕, per workspace: { [workspaceId]: pending_id[] }. */
const HIDDEN_STORAGE_KEY = "kandev.askToasts.hidden";

export type AskToastQueueInput = {
  /** The current location's pathname; its task's question is already in its chat. */
  pathname: string;
  /** Questions hidden with ✕ or answered here. */
  hiddenIds: ReadonlySet<string>;
  /** Questions answered here and waiting out the Undo window: always kept. */
  keepIds: ReadonlySet<string>;
};

export type AskToastQueue<B extends ClarificationInboxBundle> = {
  /** Newest last, at most ASK_TOAST_MAX_VISIBLE. */
  visible: B[];
  /** The rest, oldest first. */
  older: B[];
};

function createdAtMs(bundle: ClarificationInboxBundle): number {
  const ms = Date.parse(bundle.created_at);
  return Number.isNaN(ms) ? 0 : ms;
}

export function askToastQueue<B extends ClarificationInboxBundle>(
  bundles: readonly B[],
  { pathname, hiddenIds, keepIds }: AskToastQueueInput,
): AskToastQueue<B> {
  const shown = bundles
    .filter(
      (bundle) =>
        keepIds.has(bundle.pending_id) ||
        (!hiddenIds.has(bundle.pending_id) && !isTaskDetailPath(pathname, bundle.task_id)),
    )
    .sort((a, b) => createdAtMs(a) - createdAtMs(b) || a.pending_id.localeCompare(b.pending_id));
  const split = Math.max(0, shown.length - ASK_TOAST_MAX_VISIBLE);
  return { visible: shown.slice(split), older: shown.slice(0, split) };
}

function readHiddenByWorkspace(): Record<string, string[]> {
  return getLocalStorage<Record<string, string[]>>(HIDDEN_STORAGE_KEY, {});
}

/** The questions of a workspace hidden with ✕ on this device. */
export function readHiddenQuestions(workspaceId: string): ReadonlySet<string> {
  return new Set(readHiddenByWorkspace()[workspaceId] ?? []);
}

/**
 * Hides a question until it is answered. Ids gone from the workspace's
 * pending list were answered, so they are dropped and the stored list never
 * outgrows the pending one.
 */
export function hideQuestion(
  workspaceId: string,
  pendingId: string,
  pending: readonly ClarificationInboxBundle[],
): ReadonlySet<string> {
  const pendingIds = new Set(pending.map((bundle) => bundle.pending_id));
  const byWorkspace = readHiddenByWorkspace();
  const ids = (byWorkspace[workspaceId] ?? []).filter((id) => pendingIds.has(id));
  ids.push(pendingId);
  setLocalStorage(HIDDEN_STORAGE_KEY, { ...byWorkspace, [workspaceId]: ids });
  return new Set(ids);
}

export type AskToastQuestion = {
  question: ClarificationQuestion;
  questionId: string;
  /** Questions in the bundle; above 1 the toast only links to the card. */
  total: number;
};

export function firstQuestion(bundle: ClarificationInboxBundle): AskToastQuestion | null {
  const metas = bundle.messages
    .map((message) => message.metadata as ClarificationRequestMetadata | undefined)
    .filter((meta): meta is ClarificationRequestMetadata => Boolean(meta?.question))
    .sort((a, b) => (a.question_index ?? 0) - (b.question_index ?? 0));
  const first = metas[0];
  if (!first) return null;
  return {
    question: first.question,
    questionId: first.question_id ?? first.question.id,
    total: Math.max(metas.length, first.question_total ?? 0),
  };
}

/** Yes/no-style questions: two short options without descriptions. */
export function isShortChoice(question: ClarificationQuestion): boolean {
  return (
    question.options.length === 2 &&
    question.options.every(
      (option) => !option.description && option.label.length <= SHORT_CHOICE_MAX_LABEL,
    )
  );
}
