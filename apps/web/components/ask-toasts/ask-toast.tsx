"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Trans, useTranslation } from "react-i18next";
import { IconX } from "@tabler/icons-react";
import { Button } from "@kandev/ui/button";
import { Input } from "@kandev/ui/input";
import { ClarificationOptions } from "@/components/task/chat/clarification-overlay-parts";
import {
  useClarificationGroup,
  type ClarificationOutcome,
} from "@/hooks/domains/session/use-clarification-group";
import {
  ASK_TOAST_UNDO_MS,
  firstQuestion,
  isShortChoice,
  type AskToastQuestion,
} from "@/lib/ask-toasts/ask-toasts";
import { formatRelative } from "@/lib/i18n/formats";
import type { ClarificationPendingBundle } from "@/lib/api/domains/clarification-pending-api";
import type { ClarificationAnswer } from "@/lib/types/http";

export type AskToastProps = {
  bundle: ClarificationPendingBundle;
  /** The answer's words while the Undo window runs; null before answering. */
  sentAnswer: string | null;
  now: number;
  onAnswer: (pendingId: string, label: string) => void;
  onUndo: (pendingId: string) => void;
  onSubmitted: (pendingId: string) => void;
  onFailed: (bundle: ClarificationPendingBundle) => void;
  onHide: (pendingId: string) => void;
  onOpen: (bundle: ClarificationPendingBundle) => void;
};

const CARD_CLASS =
  "pointer-events-auto w-[380px] rounded-[10px] border bg-popover shadow-[0_8px_24px_rgba(40,35,25,0.13)]";

/**
 * One waiting question from another task, answerable in place. The answer is
 * held for ASK_TOAST_UNDO_MS, then sent through the chat card's own
 * submission hook (useClarificationGroup).
 */
export function AskToast(props: AskToastProps) {
  const { bundle, sentAnswer, onSubmitted, onFailed } = props;
  const asked = firstQuestion(bundle);
  const answerRef = useRef<ClarificationAnswer | null>(null);
  const group = useClarificationGroup(bundle.messages, (outcome: ClarificationOutcome) => {
    if (outcome.kind === "submission_failed") onFailed(bundle);
  });
  const submitRef = useRef(group.submitCollected);
  useEffect(() => {
    submitRef.current = group.submitCollected;
  }, [group.submitCollected]);

  useEffect(() => {
    if (sentAnswer === null) return;
    const timer = window.setTimeout(() => {
      const answer = answerRef.current;
      if (!answer) return;
      void submitRef.current({ [answer.question_id]: answer });
      onSubmitted(bundle.pending_id);
    }, ASK_TOAST_UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [sentAnswer, bundle.pending_id, onSubmitted]);

  if (!asked) return null;
  if (sentAnswer !== null) {
    return (
      <AskToastSent
        taskTitle={bundle.task_title}
        answer={sentAnswer}
        onUndo={() => props.onUndo(bundle.pending_id)}
      />
    );
  }
  const answer = (next: ClarificationAnswer, label: string) => {
    answerRef.current = next;
    props.onAnswer(bundle.pending_id, label);
  };
  return <AskToastCard {...props} asked={asked} onPick={answer} />;
}

function AskToastSent({
  taskTitle,
  answer,
  onUndo,
}: {
  taskTitle: string;
  answer: string;
  onUndo: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      data-testid="ask-toast-sent"
      className={`${CARD_CLASS} border-emerald-200 px-3.5 py-2.5 text-[12.5px] text-emerald-700 dark:border-emerald-900 dark:text-emerald-400`}
    >
      <Trans
        i18nKey="needsYouInbox:askToastSent"
        values={{ task: taskTitle, answer }}
        components={{ bold: <b className="font-semibold" /> }}
      />
      <button
        type="button"
        onClick={onUndo}
        className="ml-2 cursor-pointer text-primary hover:underline"
        data-testid="ask-toast-undo"
      >
        {t("needsYouInbox:askToastUndo")}
      </button>
    </div>
  );
}

type AskToastCardProps = AskToastProps & {
  asked: AskToastQuestion;
  onPick: (answer: ClarificationAnswer, label: string) => void;
};

function AskToastCard({ bundle, asked, now, onPick, onHide, onOpen }: AskToastCardProps) {
  const { t } = useTranslation();
  const { question, questionId, total } = asked;
  const single = total <= 1;
  return (
    <div
      className={`${CARD_CLASS} border-border px-3.5 py-3 text-popover-foreground`}
      data-testid="ask-toast"
    >
      <AskToastHeader bundle={bundle} now={now} onHide={() => onHide(bundle.pending_id)} />
      <div className="mb-2 mt-1 line-clamp-4 text-[13.5px] font-semibold leading-snug">
        {question.prompt || question.title}
      </div>
      {single && <AskToastChoices asked={asked} onPick={onPick} />}
      {single && question.allow_custom_text !== false && (
        <AskToastCustomInput
          onSend={(text) =>
            onPick({ question_id: questionId, selected_options: [], custom_text: text }, text)
          }
        />
      )}
      <div className="mt-1.5 flex gap-3 text-[11.5px]">
        <button
          type="button"
          onClick={() => onOpen(bundle)}
          className="cursor-pointer text-primary hover:underline"
          data-testid="ask-toast-open"
        >
          {single
            ? t("needsYouInbox:askToastOpenCard")
            : t("needsYouInbox:askToastOpenCardAll", { count: total })}
        </button>
      </div>
    </div>
  );
}

function AskToastHeader({
  bundle,
  now,
  onHide,
}: {
  bundle: ClarificationPendingBundle;
  now: number;
  onHide: () => void;
}) {
  const { t } = useTranslation();
  const age = formatRelative(bundle.created_at, now);
  const meta = [bundle.workflow_step_name, age].filter(Boolean).join(" · ");
  return (
    <div className="flex items-start gap-1.5 text-[11.5px] text-muted-foreground">
      <span aria-hidden="true" className="mt-[5px] size-[7px] shrink-0 rounded-full bg-amber-500" />
      <span className="min-w-0 flex-1">
        <b className="font-semibold text-foreground">{bundle.task_title}</b>
        {meta && <span> · {meta}</span>}
      </span>
      <button
        type="button"
        onClick={onHide}
        title={t("needsYouInbox:askToastHide")}
        aria-label={t("needsYouInbox:askToastHide")}
        className="-mr-1 shrink-0 cursor-pointer rounded px-1 text-muted-foreground hover:text-foreground"
        data-testid="ask-toast-hide"
      >
        <IconX className="size-3.5" />
      </button>
    </div>
  );
}

function AskToastChoices({
  asked,
  onPick,
}: {
  asked: AskToastQuestion;
  onPick: (answer: ClarificationAnswer, label: string) => void;
}) {
  const { question, questionId } = asked;
  const pick = (optionId: string) => {
    const option = question.options.find((candidate) => candidate.option_id === optionId);
    if (option) onPick({ question_id: questionId, selected_options: [optionId] }, option.label);
  };
  if (question.options.length === 0) return null;
  if (!isShortChoice(question)) {
    return (
      <div className="mb-1.5">
        <ClarificationOptions
          options={question.options}
          selectedOption={null}
          isSubmitting={false}
          customActive={false}
          onSelectOption={pick}
        />
      </div>
    );
  }
  return (
    <div className="mb-1.5 flex gap-2">
      {question.options.map((option) => (
        <button
          key={option.option_id}
          type="button"
          onClick={() => pick(option.option_id)}
          data-testid="clarification-option"
          className="flex-1 cursor-pointer rounded-lg border border-border px-3 py-2 text-sm font-semibold text-foreground/90 transition-colors hover:border-border/80 hover:bg-muted/40"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function AskToastCustomInput({ onSend }: { onSend: (text: string) => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (text) onSend(text);
  };
  return (
    <form onSubmit={submit} className="flex gap-1.5">
      <Input
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        placeholder={t("task:orTypeACustomAnswer")}
        className="h-8 flex-1 text-sm"
        controlSize="none"
        data-testid="ask-toast-input"
      />
      <Button type="submit" size="lg" className="h-8 px-3 text-sm">
        {t("needsYouInbox:askToastSend")}
      </Button>
    </form>
  );
}
