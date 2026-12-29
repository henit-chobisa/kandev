import type { TaskPR } from "@/lib/types/github";
import type { KanbanState } from "@/lib/state/slices";
import type { ThinkingBoards } from "@/lib/types/thinking-board";

type Task = KanbanState["tasks"][number];
export type Tone = "ok" | "bad" | "warn" | "run" | "calm";

/** A state on a card: words the person reads, and the colour that goes with them. */
export type LiveState = { text: string; tone: Tone };

/** What the page draws on a card from Kandev's own state (public/thinking-board/index.html, `live`). */
export type LiveCard = {
  title?: string;
  place?: string;
  states: LiveState[];
};

export type BoardPicture = { src: string } | { html: string } | { failed: string };

type Card = {
  type?: string;
  task?: string;
  url?: string;
  file?: string;
  live?: LiveCard;
  picture?: BoardPicture;
};
type Board = { nodes?: Card[] };

export type LiveSources = {
  taskId: string;
  findTask: (id: string) => { task: Task; stepTitle?: string } | null;
  prsOfTask: (id: string) => readonly TaskPR[];
  findPR: (url: string) => TaskPR | undefined;
  pictures: Readonly<Record<string, BoardPicture>>;
  words: (key: string) => string;
};

const TASK_STATES: Record<string, { key: string; tone: Tone }> = {
  CREATED: { key: "task:statusTodo", tone: "calm" },
  TODO: { key: "task:statusTodo", tone: "calm" },
  SCHEDULING: { key: "task:statusInProgress", tone: "run" },
  IN_PROGRESS: { key: "task:statusInProgress", tone: "run" },
  REVIEW: { key: "task:statusInReview", tone: "warn" },
  WAITING_FOR_INPUT: { key: "task:waitingReasonAwaitingAnswer", tone: "warn" },
  BLOCKED: { key: "task:statusBlocked", tone: "bad" },
  COMPLETED: { key: "task:statusCompleted", tone: "ok" },
  FAILED: { key: "task:failed", tone: "bad" },
  CANCELLED: { key: "task:statusCancelled", tone: "calm" },
};
const CHECKS: Record<string, { key: string; tone: Tone }> = {
  success: { key: "github:checksPassed", tone: "ok" },
  failure: { key: "github:checksFailed", tone: "bad" },
  unstable: { key: "github:checksNotSuccessful", tone: "bad" },
  pending: { key: "github:checksRunning", tone: "run" },
};

export function currentTaskId(id: string, boardTaskId: string) {
  return id === "current" ? boardTaskId : id;
}

function taskState(task: Task): { key: string; tone: Tone } | undefined {
  if (task.taskPendingAction ?? task.primarySessionPendingAction) {
    return { key: "task:waitingReasonAwaitingAnswer", tone: "warn" };
  }
  if (["RUNNING", "STARTING"].includes(task.primarySessionState ?? "")) {
    return { key: "task:statusWorking", tone: "run" };
  }
  if (task.blocked) return TASK_STATES.BLOCKED;
  return TASK_STATES[task.state ?? ""];
}

function prStates(pr: TaskPR, words: LiveSources["words"]): LiveState[] {
  if (pr.state === "merged") return [{ text: words("github:merged"), tone: "ok" }];
  if (pr.state === "closed") return [{ text: words("github:closed"), tone: "calm" }];
  const found = [
    CHECKS[pr.checks_state],
    pr.review_state === "approved" && { key: "github:approved", tone: "ok" as const },
    pr.review_state === "changes_requested" && {
      key: "github:changesRequested",
      tone: "bad" as const,
    },
  ];
  return found.flatMap((state) => (state ? [{ text: words(state.key), tone: state.tone }] : []));
}

function liveTask(id: string, sources: LiveSources): LiveCard {
  const found = sources.findTask(currentTaskId(id, sources.taskId));
  if (!found) {
    return { states: [{ text: sources.words("task:thinkingBoardTaskUnknown"), tone: "calm" }] };
  }
  const { task, stepTitle } = found;
  const state = taskState(task);
  const prs = sources.prsOfTask(task.id).map((pr) => {
    const states = prStates(pr, sources.words);
    return {
      text: [`#${pr.pr_number}`, ...states.map(({ text }) => text)].join(" · "),
      tone: states.find(({ tone }) => tone === "bad")?.tone ?? states[0]?.tone ?? "calm",
    };
  });
  return {
    title: task.title,
    place: stepTitle,
    states: [...(state ? [{ text: sources.words(state.key), tone: state.tone }] : []), ...prs],
  };
}

function withLive(card: Card, sources: LiveSources): Card {
  if (card.type === "task" && card.task) return { ...card, live: liveTask(card.task, sources) };
  if (card.type === "pr" && card.url) {
    const pr = sources.findPR(card.url);
    if (!pr) return card;
    return { ...card, live: { place: `#${pr.pr_number}`, states: prStates(pr, sources.words) } };
  }
  if (card.type === "picture" && card.file) {
    return { ...card, picture: sources.pictures[card.file] };
  }
  return card;
}

/** Fills the cards that stand for something in Kandev with how it is now. */
export function withLiveCards(boards: ThinkingBoards, sources: LiveSources): ThinkingBoards {
  return Object.fromEntries(
    Object.entries(boards as Record<string, Board>).map(([id, board]) => [
      id,
      { ...board, nodes: (board.nodes ?? []).map((card) => withLive(card, sources)) },
    ]),
  );
}

/** The files that picture cards show. */
export function pictureFiles(boards: ThinkingBoards): string[] {
  const cards = Object.values(boards as Record<string, Board>).flatMap(({ nodes }) => nodes ?? []);
  return [
    ...new Set(cards.flatMap(({ type, file }) => (type === "picture" && file ? [file] : []))),
  ];
}
