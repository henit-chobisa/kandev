"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@kandev/ui/button";
import { Textarea } from "@kandev/ui/textarea";
import { useRouter } from "@/lib/routing/client-router";
import { linkToTask } from "@/lib/links";
import { askState, findClarificationBundle, type AttentionIntent } from "@/lib/pwa/attention";
import { sendMessageRequest } from "@/hooks/message-request";
import { useClarificationGroup } from "@/hooks/domains/session/use-clarification-group";
import { useTaskPR } from "@/hooks/domains/github/use-task-pr";
import type {
  ClarificationAnswer,
  ClarificationRequestMetadata,
  Message,
  Task,
} from "@/lib/types/http";
import {
  AlreadyHandled,
  SHEET_BUTTON_CLASS,
  SheetHeading,
  SheetLoading,
  useAnsweredClose,
  useSessionMessages,
} from "./attention-sheet-parts";

// i18n-exempt: agent-facing prompt, not UI copy
const RESUME_PROMPT = "Please continue where you left off.";

function questionOf(message: Message) {
  const meta = message.metadata as ClarificationRequestMetadata;
  return { id: meta.question_id ?? meta.question.id, question: meta.question };
}

function byQuestionIndex(a: Message, b: Message) {
  const ai = (a.metadata as ClarificationRequestMetadata).question_index ?? 0;
  const bi = (b.metadata as ClarificationRequestMetadata).question_index ?? 0;
  return ai - bi;
}

type QuestionAttentionProps = {
  intent: Extract<AttentionIntent, { kind: "question" }>;
  sessionId: string | null;
  onDone: () => void;
};

export function QuestionAttention({ intent, sessionId, onDone }: QuestionAttentionProps) {
  const { messages, loaded } = useSessionMessages(sessionId);
  const state = askState(intent, messages, loaded);
  const { acted, markActed } = useAnsweredClose(state, onDone);
  const bundle = useMemo(
    () => findClarificationBundle(messages, intent.pendingId).sort(byQuestionIndex),
    [messages, intent.pendingId],
  );
  if (state === "loading") return <SheetLoading />;
  if (state === "handled" && !acted) return <AlreadyHandled onDone={onDone} />;
  return <QuestionForm bundle={bundle} onAct={markActed} onDone={onDone} />;
}

function QuestionForm({
  bundle,
  onAct,
  onDone,
}: {
  bundle: Message[];
  onAct: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const group = useClarificationGroup(bundle);
  const questions = bundle.map(questionOf);
  const currentIndex = questions.findIndex((q) => !(q.id in group.answers));
  const current = questions[currentIndex === -1 ? questions.length - 1 : currentIndex];
  useEffect(() => {
    if (group.submitState === "ok") onDone();
  }, [group.submitState, onDone]);
  if (group.submitState === "expired") return <AlreadyHandled onDone={onDone} />;
  if (!current) return <SheetLoading />;

  const answer = (value: ClarificationAnswer) => {
    onAct();
    const next = { ...group.answers, [current.id]: value };
    if (Object.keys(next).length >= questions.length) void group.submitCollected(next);
    else group.recordAnswer(current.id, value);
  };
  const busy = group.submitState === "submitting";
  const options = current.question.options ?? [];
  const allowText = current.question.allow_custom_text !== false || options.length === 0;
  return (
    <div className="flex flex-col gap-3" data-testid="attention-question">
      <SheetHeading
        title={current.question.title || t("task:pushAttentionQuestionTitle")}
        detail={current.question.prompt}
      />
      {questions.length > 1 ? (
        <div className="text-xs text-muted-foreground">
          {t("task:pushAttentionQuestionProgress", {
            current: currentIndex + 1,
            total: questions.length,
          })}
        </div>
      ) : null}
      {options.map((option) => (
        <Button
          key={option.option_id}
          variant="outline"
          className={`${SHEET_BUTTON_CLASS} h-auto min-h-12 whitespace-normal py-2`}
          disabled={busy}
          onClick={() => answer({ question_id: current.id, selected_options: [option.option_id] })}
        >
          {option.label}
        </Button>
      ))}
      {allowText ? (
        <ReplyBox
          key={current.id}
          autoFocus={options.length === 0}
          busy={busy}
          onSend={(text) => answer({ question_id: current.id, custom_text: text })}
        />
      ) : null}
      {group.submitState === "error" ? <SendFailed /> : null}
    </div>
  );
}

function SendFailed() {
  const { t } = useTranslation();
  return <div className="text-sm text-destructive">{t("task:pushAttentionSendFailed")}</div>;
}

function ReplyBox({
  autoFocus,
  busy,
  placeholder,
  onSend,
}: {
  autoFocus: boolean;
  busy: boolean;
  placeholder?: string;
  onSend: (text: string) => void;
}) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  const trimmed = text.trim();
  return (
    <div className="flex flex-col gap-2">
      <Textarea
        ref={ref}
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={placeholder ?? t("task:pushAttentionReplyPlaceholder")}
        className="min-h-20 text-base"
        data-testid="attention-reply"
      />
      <Button
        className={SHEET_BUTTON_CLASS}
        disabled={busy || !trimmed}
        onClick={() => onSend(trimmed)}
      >
        {t("task:pushAttentionSend")}
      </Button>
    </div>
  );
}

type StalledAttentionProps = {
  failed: boolean;
  task: Task | null;
  taskId: string;
  sessionId: string | null;
  onDone: () => void;
};

export function StalledAttention({
  failed,
  task,
  taskId,
  sessionId,
  onDone,
}: StalledAttentionProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [writing, setWriting] = useState(false);
  const send = async (finalMessage: string) => {
    if (!sessionId) return;
    setBusy(true);
    setError(false);
    try {
      await sendMessageRequest({
        taskId,
        resolvedSessionId: sessionId,
        finalMessage,
        modelToSend: undefined,
        planMode: false,
      });
      onDone();
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  };
  const messageLead = () => {
    if (task?.parent_id) router.push(linkToTask(task.parent_id));
    else setWriting(true);
  };
  return (
    <div className="flex flex-col gap-3" data-testid="attention-stalled">
      <SheetHeading
        title={failed ? t("task:pushAttentionFailedTitle") : t("task:pushAttentionStalledTitle")}
        detail={task?.title}
      />
      {writing ? (
        <ReplyBox
          autoFocus
          busy={busy}
          placeholder={t("task:pushAttentionMessageLead")}
          onSend={(text) => void send(text)}
        />
      ) : (
        <>
          <Button
            className={SHEET_BUTTON_CLASS}
            disabled={busy || !sessionId}
            onClick={() => void send(RESUME_PROMPT)}
            data-testid="attention-resume"
          >
            {t("task:pushAttentionResume")}
          </Button>
          <Button variant="outline" className={SHEET_BUTTON_CLASS} onClick={messageLead}>
            {t("task:pushAttentionMessageLead")}
          </Button>
        </>
      )}
      {error ? <SendFailed /> : null}
    </div>
  );
}

export function DoneAttention({
  task,
  taskId,
  onDone,
}: {
  task: Task | null;
  taskId: string;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const { prs } = useTaskPR(taskId);
  // A browser opens one window per tap, so the button opens the first PR and
  // the list above links every one.
  const openPRs = () => {
    if (prs[0]) window.open(prs[0].pr_url, "_blank", "noopener");
    onDone();
  };
  return (
    <div className="flex flex-col gap-3" data-testid="attention-done">
      <SheetHeading title={t("task:pushAttentionDoneTitle")} detail={task?.title} />
      {prs.length > 0 ? (
        <ul className="flex flex-col gap-1 text-sm">
          {prs.map((pr) => (
            <li key={pr.id} className="truncate">
              <a href={pr.pr_url} target="_blank" rel="noopener noreferrer" className="underline">
                {`#${pr.pr_number} ${pr.pr_title}`}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <div className="text-sm text-muted-foreground">{t("task:pushAttentionNoPRs")}</div>
      )}
      {prs.length > 0 ? (
        <Button className={SHEET_BUTTON_CLASS} onClick={openPRs} data-testid="attention-open-prs">
          {t("task:pushAttentionOpenPRs")}
        </Button>
      ) : null}
      <Button variant="outline" className={SHEET_BUTTON_CLASS} onClick={onDone}>
        {t("task:pushAttentionClose")}
      </Button>
    </div>
  );
}
