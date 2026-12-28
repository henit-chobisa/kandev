"use client";

import { useState, type ReactNode } from "react";
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconPhone,
  IconTerminal,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { Button } from "@kandev/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@kandev/ui/collapsible";
import { cn } from "@kandev/ui/lib/utils";
import { MemoizedMarkdown } from "@/components/shared/memoized-markdown";
import type { Message } from "@/lib/types/http";
import {
  countSpokenLines,
  voiceCallLines,
  voiceCallMinutes,
  voiceCallRecordOf,
  type VoiceCallEntry,
  type VoiceCallLine,
  type VoiceCallRecord,
} from "./record";
import { useSendVoiceCall, useSessionMessages, type SendVoiceCall } from "./use-voice-call";

function Caption({ who, text, faded }: { who: "you" | "claude"; text: string; faded?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className="grid grid-cols-[54px_1fr] gap-2 py-1 text-[13px] leading-normal">
      <span className={cn("text-xs text-muted-foreground", who === "claude" && "text-primary")}>
        {who === "you" ? t("task:voiceCallYou") : t("task:voiceCallClaude")}
      </span>
      <span className={cn("whitespace-pre-wrap break-words", faded && "text-muted-foreground")}>
        {text}
      </span>
    </div>
  );
}

/** What the agent did during the call, indented under the captions. */
function Work({ children }: { children: ReactNode }) {
  return <div className="ml-[62px] border-l-2 border-border py-0.5 pl-2.5">{children}</div>;
}

function ToolRow({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
      <IconTerminal className="h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0 break-all">{children}</span>
    </div>
  );
}

function Answered({ entry }: { entry: VoiceCallEntry }) {
  const { t } = useTranslation();
  const command = <span className="text-foreground">{entry.text}</span>;
  if (entry.decision === "allow") {
    return (
      <Work>
        <ToolRow>
          {t("task:voiceCallRan")} {command}
        </ToolRow>
        <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-500">
          <IconCheck className="h-3.5 w-3.5" />
          {t("task:voiceCallApproved")}
        </div>
      </Work>
    );
  }
  return (
    <Work>
      <ToolRow>
        {t("task:voiceCallDidNotRun")} {command} · {entry.note || t("task:voiceCallYouDenied")}
      </ToolRow>
    </Work>
  );
}

/** A permission request made during a call. */
export function VoiceCallApproval({ entry, send }: { entry: VoiceCallEntry; send: SendVoiceCall }) {
  const { t } = useTranslation();
  if (entry.decision) return <Answered entry={entry} />;
  const answer = (behavior: "allow" | "deny") =>
    void send("answer", { request_id: entry.request_id, behavior });
  return (
    <Work>
      <div
        data-testid="voice-call-approval"
        className="my-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5"
      >
        <div className="flex items-center gap-2 text-[13px] font-medium">
          <IconAlertTriangle className="h-4 w-4 text-amber-500" />
          {entry.tool === "Bash"
            ? t("task:voiceCallWantsCommand")
            : t("task:voiceCallWantsTool", { tool: entry.tool })}
        </div>
        <code className="my-1.5 block whitespace-pre-wrap break-all rounded-md border bg-background px-2 py-1.5 font-mono text-xs">
          {entry.text}
        </code>
        <div className="mb-2 text-xs text-muted-foreground">{t("task:voiceCallSpokenYes")}</div>
        <div className="flex gap-1.5">
          <Button
            type="button"
            size="sm"
            className="cursor-pointer"
            onClick={() => answer("allow")}
          >
            {t("task:voiceCallApprove")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="cursor-pointer"
            onClick={() => answer("deny")}
          >
            {t("task:voiceCallDeny")}
          </Button>
        </div>
      </div>
    </Work>
  );
}

function Line({ line, send }: { line: VoiceCallLine; send: SendVoiceCall }) {
  switch (line.who) {
    case "you":
    case "claude":
      return <Caption who={line.who} text={line.text} />;
    case "typed":
      return <Caption who="you" text={line.text} />;
    case "agent":
      return (
        <Work>
          <div className="markdown-body max-w-none text-[13px]">
            <MemoizedMarkdown content={line.text} />
          </div>
        </Work>
      );
    case "tool":
      return (
        <Work>
          <ToolRow>{line.text}</ToolRow>
        </Work>
      );
    case "approval":
      return <VoiceCallApproval entry={line} send={send} />;
  }
}

function lineKey(line: VoiceCallLine) {
  return "seq" in line ? `entry-${line.seq}` : `typed-${line.id}`;
}

const GROUP = "my-3 overflow-hidden rounded-lg border font-sans";
const HEAD = "flex items-center gap-2 bg-muted px-3 py-2 text-[13px] font-medium";

function EndedHead({ record, lines }: { record: VoiceCallRecord; lines: number }) {
  const { t } = useTranslation();
  const hasTalk = record.entries.length > 0 || lines > 0;
  return (
    <>
      <IconPhone className="h-4 w-4" />
      {t("task:voiceCallTitle")}
      {hasTalk && (
        <span className="font-normal text-muted-foreground">
          · {t("task:voiceCallMinutes", { count: voiceCallMinutes(record) })} ·{" "}
          {t("task:voiceCallLineCount", { count: lines })}
        </span>
      )}
    </>
  );
}

function Lines({ lines, send }: { lines: VoiceCallLine[]; send: SendVoiceCall }) {
  return lines.map((line) => <Line key={lineKey(line)} line={line} send={send} />);
}

function EndedBlock({
  record,
  lines,
  send,
}: {
  record: VoiceCallRecord;
  lines: VoiceCallLine[];
  send: SendVoiceCall;
}) {
  const { t } = useTranslation();
  const [isOpen, setOpen] = useState(false);
  // A call that failed says why, so its block is never a bare title.
  const outcome = record.end_text || record.problem_text;
  const Chevron = isOpen ? IconChevronDown : IconChevronRight;
  return (
    <Collapsible open={isOpen} onOpenChange={setOpen} className={GROUP} data-testid="voice-call">
      <div className={HEAD}>
        <EndedHead record={record} lines={countSpokenLines(lines)} />
        {lines.length > 0 && (
          <CollapsibleTrigger className="ml-auto flex cursor-pointer items-center gap-1 text-xs text-muted-foreground">
            {isOpen ? t("task:voiceCallHide") : t("task:voiceCallShow")}
            <Chevron className="h-3.5 w-3.5" />
          </CollapsibleTrigger>
        )}
      </div>
      {outcome && <div className="px-3 py-1.5 text-xs text-muted-foreground">{outcome}</div>}
      <CollapsibleContent className="px-3 pb-2.5 pt-1.5">
        <Lines lines={lines} send={send} />
      </CollapsibleContent>
    </Collapsible>
  );
}

/** The one "Call with Claude" block of a call: live, then collapsed. */
export function VoiceCallBlock({ message }: { message: Message }) {
  const { t } = useTranslation();
  const record = voiceCallRecordOf(message);
  const messages = useSessionMessages(message.session_id);
  const send = useSendVoiceCall(message.session_id);
  if (!record || record.state === "waiting") return null;
  const lines = voiceCallLines(record, messages);
  if (record.state === "ended") return <EndedBlock record={record} lines={lines} send={send} />;
  return (
    <div className={GROUP} data-testid="voice-call">
      <div className={HEAD}>
        <span
          className="size-2 animate-pulse rounded-full bg-emerald-500 ring-[3px] ring-emerald-500/25"
          aria-hidden
        />
        {t("task:voiceCallTitle")}
        <span className="font-normal text-muted-foreground">· {t("task:voiceCallLive")}</span>
      </div>
      <div className="px-3 pb-2.5 pt-1.5">
        {record.state === "connecting" && (
          <Caption who="claude" text={t("task:voiceCallConnectingShort")} faded />
        )}
        <Lines lines={lines} send={send} />
      </div>
    </div>
  );
}
