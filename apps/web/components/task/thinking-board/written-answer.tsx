"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@kandev/ui/button";
import { MemoizedMarkdown } from "@/components/shared/memoized-markdown";
import { useSessionMessages } from "@/components/task/chat/voice-call/use-voice-call";
import { captionOf, lastAnswer } from "./board-feed";

/** Markdown marks alone do not make an answer longer than its caption. */
const MARKS_LENGTH = 60;

/** The last answer in full, for when its caption is only the beginning. */
export function WrittenAnswer({ taskId, sessionId }: { taskId: string; sessionId: string }) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const answer = lastAnswer(useSessionMessages(sessionId))?.content.trim() ?? "";
  if (answer.length <= captionOf(answer).length + MARKS_LENGTH) return null;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-expanded={isOpen}
        className="h-7 cursor-pointer"
        onClick={() => setIsOpen((open) => !open)}
      >
        {t(isOpen ? "task:thinkingBoardHideAnswer" : "task:thinkingBoardReadAnswer")}
      </Button>
      {isOpen && (
        <div
          data-testid="thinking-board-answer"
          className="markdown-body max-h-[65dvh] w-[42rem] max-w-full overflow-auto rounded-lg border bg-background p-5 text-sm shadow-md"
        >
          <MemoizedMarkdown content={answer} taskId={taskId} />
        </div>
      )}
    </>
  );
}
