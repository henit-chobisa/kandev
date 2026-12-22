"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import type { Message } from "@/lib/types/http";
import { MemoizedMarkdown } from "@/components/shared/memoized-markdown";
import { resolveMessageTimeLocale } from "@/lib/i18n/message-time";
import { cn } from "@/lib/utils";
import { agentTaskReferenceComponents } from "../messages/agent-task-reference-components";
import { timeOf, type LeadNote } from "./lead-chat-context";

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

/** Wall-clock time ("11:26") in the reader's locale. */
export function formatClock(time: number): string {
  const locale = resolveMessageTimeLocale();
  let formatter = clockFormatters.get(locale);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { timeStyle: "short" });
    clockFormatters.set(locale, formatter);
  }
  return formatter.format(new Date(time));
}

/** A formatter for "23 s", "6 min", "1 h 4 min". */
export function useFormatLeadDuration(): (seconds: number) => string {
  const { t } = useTranslation("chat");
  return useCallback(
    (seconds: number) => {
      const total = Math.max(0, Math.round(seconds));
      if (total < 60) return t("chat:leadChatDurationSeconds", { count: total });
      const minutes = Math.floor(total / 60);
      if (minutes < 60) return t("chat:leadChatDurationMinutes", { count: minutes });
      return t("chat:leadChatDurationHours", {
        hours: Math.floor(minutes / 60),
        minutes: minutes % 60,
      });
    },
    [t],
  );
}

export function ClockTime({ createdAt, className }: { createdAt: string; className?: string }) {
  const time = timeOf(createdAt);
  if (time === null) return null;
  return (
    <time dateTime={createdAt} className={cn("text-[11.5px] text-muted-foreground", className)}>
      {formatClock(time)}
    </time>
  );
}

/** One centred grey line with hairlines either side ("Run API moved to Build · 11:26"). */
export function LeadEventLine({
  children,
  tone = "muted",
  testId = "lead-chat-event-line",
}: {
  children: ReactNode;
  tone?: "muted" | "new";
  testId?: string;
}) {
  const hairline = tone === "new" ? "bg-orange-200 dark:bg-orange-900/60" : "bg-border/70";
  return (
    <div
      data-testid={testId}
      role="separator"
      className={cn(
        "my-1 flex items-center gap-2.5 text-[11.5px]",
        tone === "new" ? "text-orange-700 dark:text-orange-400" : "text-muted-foreground",
      )}
    >
      <div className={cn("h-px flex-1", hairline)} />
      <span className="min-w-0 text-center">{children}</span>
      <div className={cn("h-px flex-1", hairline)} />
    </div>
  );
}

/** "Moved to Build · 11:26", or any other event with its clock time. */
export function LeadEventWithTime({ text, createdAt }: { text: string; createdAt: string }) {
  const time = timeOf(createdAt);
  return (
    <LeadEventLine>
      {text}
      {time !== null && ` · ${formatClock(time)}`}
    </LeadEventLine>
  );
}

/** "Today", "Yesterday" or the date, centred above a day's first row. */
export function LeadDayDivider({ time }: { time: number }) {
  const { t, i18n } = useTranslation("chat");
  const date = new Date(time);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  let label: string;
  if (date.toDateString() === today.toDateString()) label = t("chat:leadChatToday");
  else if (date.toDateString() === yesterday.toDateString()) label = t("chat:leadChatYesterday");
  else label = date.toLocaleDateString(i18n.language, { dateStyle: "medium" });
  return (
    <div
      data-testid="lead-chat-day-divider"
      className="my-2 text-center text-[11.5px] text-muted-foreground"
    >
      {label}
    </div>
  );
}

/** The "New since you looked" line before the first row newer than the last visit. */
export function LeadNewSinceDivider() {
  const { t } = useTranslation("chat");
  return (
    <LeadEventLine tone="new" testId="unread-divider">
      {t("chat:leadChatNewSince")}
    </LeadEventLine>
  );
}

function useNoteLabel(note: LeadNote): string {
  const { t } = useTranslation("chat");
  const verbs: Record<LeadNote["verb"], string> = {
    steered: t("chat:leadChatVerbSteered"),
    answered: t("chat:leadChatVerbAnswered"),
    asked: t("chat:leadChatVerbAsked"),
    message: t("chat:leadChatVerbMessage"),
  };
  const verb = verbs[note.verb];
  if (note.from === "lead") return t("chat:leadChatFromLead", { verb });
  return t("chat:leadChatFromCard", { title: note.title || t("chat:leadChatCardFallback"), verb });
}

/** A message another agent sent, written on the page under one small label. */
export function LeadAgentNote({
  note,
  comment,
  worktreePath,
  onOpenFile,
}: {
  note: LeadNote;
  comment: Message;
  worktreePath?: string;
  onOpenFile?: (path: string) => void;
}) {
  const { t } = useTranslation("chat");
  const label = useNoteLabel(note);
  return (
    <div data-testid="lead-chat-agent-note" className="flex w-full flex-col gap-1">
      <div className="text-[11.5px] text-amber-800 dark:text-amber-500">{label}</div>
      <div className="markdown-body max-w-none text-[13px]">
        <MemoizedMarkdown
          components={agentTaskReferenceComponents}
          content={comment.content || t("chat:leadChatEmpty")}
          taskId={comment.task_id}
          worktreePath={worktreePath}
          onOpenFile={onOpenFile}
        />
      </div>
    </div>
  );
}

/** Open task-list items from an agent message, as checkboxes that answer the task. */
export function LeadAttentionItems({
  items,
  onDone,
}: {
  items: string[];
  onDone: (item: string) => void;
}) {
  const { t } = useTranslation("chat");
  const [sent, setSent] = useState<ReadonlySet<number>>(() => new Set());
  return (
    <div
      data-testid="lead-chat-attention"
      className="mt-2 rounded-lg border border-orange-200 bg-orange-50/60 px-3 py-2 dark:border-orange-900/60 dark:bg-orange-950/20"
    >
      <div className="mb-0.5 text-[11px] font-medium uppercase tracking-[0.04em] text-orange-800 dark:text-orange-400">
        {t("chat:leadChatNeedsYou", { count: items.length })}
      </div>
      {items.map((item, index) => {
        const done = sent.has(index);
        return (
          <button
            key={`${index}-${item}`}
            type="button"
            disabled={done}
            aria-pressed={done}
            onClick={() => {
              setSent((prev) => new Set(prev).add(index));
              onDone(item);
            }}
            className="flex w-full cursor-pointer items-start gap-2.5 border-0 bg-transparent py-1.5 text-left text-[13px] leading-normal text-foreground disabled:cursor-default"
          >
            <span
              aria-hidden="true"
              className={cn(
                "mt-0.5 flex h-3.5 w-3.5 flex-none items-center justify-center rounded border-[1.5px] text-[10px]",
                done
                  ? "border-foreground bg-foreground text-background"
                  : "border-muted-foreground/60",
              )}
            >
              {done ? "✓" : null}
            </span>
            <span className={cn("min-w-0 flex-1", done && "text-muted-foreground line-through")}>
              {item}
            </span>
            {done && (
              <span className="whitespace-nowrap text-[11.5px] text-green-700 dark:text-green-500">
                {t("chat:leadChatSent")}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function useNow(enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [enabled]);
  return now;
}

export type LeadLiveState =
  | { kind: "waiting"; cards: number }
  | { kind: "running"; label: string | null; command: string | null; since: number | null }
  | null;

/**
 * The live line in the composer's bottom strip: what the agent is doing right
 * now. A running agent's thin indeterminate bar lies along the strip's top edge.
 */
/** "mcp__kandev__get_task_conversation_kandev" reads as "Kandev: get task conversation". */
function readableToolName(name: string): string {
  const m = /^mcp__([a-z0-9-]+)__(.+)$/i.exec(name);
  if (!m) return name;
  const server = m[1];
  const tool = m[2].replace(new RegExp(`_${server}$`, "i"), "").replace(/_/g, " ");
  return `${server.charAt(0).toUpperCase()}${server.slice(1)}: ${tool}`;
}

export function LeadLiveLine({ state }: { state: LeadLiveState }) {
  const { t } = useTranslation("chat");
  const formatDuration = useFormatLeadDuration();
  const now = useNow(state?.kind === "running");
  if (!state) return null;
  if (state.kind === "waiting") {
    return (
      <div data-testid="lead-chat-live-line" className="flex min-w-0 items-center gap-1.5">
        <span aria-hidden="true">⧗</span>
        <span className="min-w-0 truncate">
          {t("chat:leadChatWaitingOnCards", { count: state.cards })}
        </span>
      </div>
    );
  }
  const label = state.command
    ? t("chat:leadChatRunningCommand", { command: state.command })
    : (state.label && readableToolName(state.label)) || t("chat:leadChatWorking");
  const elapsed = state.since !== null ? formatDuration((now - state.since) / 1000) : null;
  return (
    <div data-testid="lead-chat-live-line" className="flex min-w-0 items-center gap-1.5">
      <span
        aria-hidden="true"
        className="h-[7px] w-[7px] flex-none rounded-full bg-muted-foreground/70"
      />
      <span className="min-w-0 truncate">
        {label}
        {elapsed && ` · ${elapsed}`}
      </span>
      <span
        role="progressbar"
        aria-label={label}
        className="absolute inset-x-0 top-0 h-[2px] animate-pulse bg-muted-foreground/30"
      />
    </div>
  );
}

/** Three pill replies that send straight away (in the composer's tool row). */
export function LeadQuickReplies({
  replies,
  onSend,
}: {
  replies: string[];
  onSend: (text: string) => void;
}) {
  return (
    <div data-testid="lead-chat-quick-replies" className="contents">
      {replies.map((reply) => (
        <button
          key={reply}
          type="button"
          onClick={() => onSend(reply)}
          className="cursor-pointer whitespace-nowrap rounded-[12px] border border-border bg-[#faf9f7] px-2 py-[3px] text-[11.5px] leading-tight text-foreground hover:bg-muted/60 dark:bg-muted/30"
        >
          {reply}
        </button>
      ))}
    </div>
  );
}
