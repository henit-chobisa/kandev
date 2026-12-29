"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { IconArrowUp, IconPictureInPicture, IconX } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { Button } from "@kandev/ui/button";
import { Input } from "@kandev/ui/input";
import { VoiceCallButton } from "@/components/task/chat/voice-call/voice-call-button";
import { VoiceCallStrip } from "@/components/task/chat/voice-call/voice-call-strip";
import { useSessionMessages, useVoiceCall } from "@/components/task/chat/voice-call/use-voice-call";
import { useSessionMessages as useLiveMessages } from "@/hooks/domains/session/use-session-messages";
import { useMessageHandler } from "@/hooks/use-message-handler";
import { cn } from "@/lib/utils";
import { hasPendingClarification } from "@/lib/utils/pending-clarification";
import { openExternalLink } from "@/lib/desktop/external-links";
import { linkToTask } from "@/lib/links";
import { useRouter } from "@/lib/routing/client-router";
import { getWebSocketClient } from "@/lib/ws/connection";
import { currentTaskId } from "./live-cards";
import { NeedsYou } from "./needs-you";
import { useOpenBoard } from "./open-board";
import { SmallWindowBackdrop, SmallWindowFrame, useSmallWindow } from "./small-window";
import { useBoardPage, type OpenedCard } from "./use-board-page";
import { WrittenAnswer } from "./written-answer";

type Ids = { taskId: string; sessionId: string };

// The first release let browsers keep this page for a year; "?v=3" gets past that copy.
const PAGE = `${import.meta.env.BASE_URL}thinking-board/index.html?v=3`;

function AskForm({ taskId, sessionId, onAsked }: Ids & { onAsked: (text: string) => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState("");
  const [hasFailed, setHasFailed] = useState(false);
  const messages = useSessionMessages(sessionId);
  const { handleSendMessage } = useMessageHandler({
    resolvedSessionId: sessionId,
    taskId,
    sessionModel: null,
    activeModel: null,
    hasPendingClarification: hasPendingClarification(messages),
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const message = text.trim();
    if (!message) return;
    setText("");
    setHasFailed(false);
    onAsked(message);
    try {
      if ((await handleSendMessage({ message })) !== false) return;
    } catch (error) {
      console.error("Failed to send from the thinking board:", error);
    }
    setText(message);
    setHasFailed(true);
  };

  return (
    <form onSubmit={submit} className="flex items-center gap-1.5">
      {hasFailed && (
        <span role="alert" className="text-xs text-destructive">
          {t("task:thinkingBoardNotSent")}
        </span>
      )}
      <Input
        autoFocus
        value={text}
        onChange={(event) => setText(event.target.value)}
        placeholder={t("task:thinkingBoardAsk")}
        aria-label={t("task:thinkingBoardAsk")}
        className="h-8 w-[min(20rem,50vw)] bg-background text-sm"
      />
      <Button
        type="submit"
        size="icon"
        disabled={!text.trim()}
        aria-label={t("task:thinkingBoardSend")}
        className="h-8 w-8 cursor-pointer"
      >
        <IconArrowUp className="h-4 w-4" />
      </Button>
    </form>
  );
}

/** A click on a card that stands for something opens it. The board stays, in its small window. */
function useOpenCard(taskId: string, onShrink: () => void) {
  const router = useRouter();
  return useCallback(
    ({ task, url }: OpenedCard) => {
      if (url && /^https?:\/\//.test(url)) void openExternalLink(url).catch(() => undefined);
      if (!task) return;
      onShrink();
      const id = currentTaskId(task, taskId);
      if (id !== taskId) router.push(linkToTask(id));
    },
    [router, taskId, onShrink],
  );
}

type ScreenProps = Ids & { isSmall: boolean; onShrink: () => void; onClose: () => void };

function BoardScreen({ taskId, sessionId, isSmall, onShrink, onClose }: ScreenProps) {
  const { t } = useTranslation();
  const { frame, look, hasFailed, showAsked } = useBoardPage(
    { taskId, sessionId },
    useOpenCard(taskId, onShrink),
  );
  // The page changes its own look later; a new address would load it again.
  const [src] = useState(`${PAGE}#${look}`);
  const { isOnCall } = useVoiceCall(sessionId);
  return (
    <>
      <iframe
        ref={frame}
        src={src}
        title={t("task:thinkingBoardTitle")}
        tabIndex={-1}
        className="absolute inset-0 h-full w-full border-0"
      />
      {/* Hidden, not removed: words typed but not sent stay. */}
      <div
        hidden={isSmall}
        className="absolute right-6 top-5 flex max-w-[calc(100%-3rem)] flex-col items-end gap-2 [&[hidden]]:hidden"
      >
        <div className="flex items-center gap-1.5">
          {!isOnCall && <AskForm taskId={taskId} sessionId={sessionId} onAsked={showAsked} />}
          <VoiceCallButton sessionId={sessionId} taskId={taskId} hidden={isOnCall} />
          {isOnCall && <VoiceCallStrip sessionId={sessionId} />}
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t("task:thinkingBoardShrink")}
            title={t("task:thinkingBoardShrink")}
            className="h-8 w-8 cursor-pointer"
            onClick={onShrink}
          >
            <IconPictureInPicture className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label={t("task:thinkingBoardClose")}
            className="h-8 w-8 cursor-pointer"
            onClick={onClose}
          >
            <IconX className="h-4 w-4" />
          </Button>
        </div>
        {!isOnCall && <VoiceCallStrip sessionId={sessionId} />}
        {hasFailed && (
          <p role="alert" className="text-sm text-destructive">
            {t("task:thinkingBoardFailed")}
          </p>
        )}
        <NeedsYou sessionId={sessionId} />
        <WrittenAnswer taskId={taskId} sessionId={sessionId} />
      </div>
    </>
  );
}

/** The board keeps following its task while another page of Kandev is open. */
function useFollowTask({ taskId, sessionId }: Ids) {
  useLiveMessages(sessionId);
  useEffect(() => getWebSocketClient()?.subscribe(taskId), [taskId]);
}

/** While the board covers Kandev, the keyboard stays on the board and Escape closes it. */
function useCoverKandev(isCovering: boolean, onClose: () => void) {
  useEffect(() => {
    if (!isCovering) return;
    const app = document.querySelector<HTMLElement>('[data-testid="app-shell"]');
    app?.setAttribute("inert", "");
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      app?.removeAttribute("inert");
      window.removeEventListener("keydown", onKey);
    };
  }, [isCovering, onClose]);
}

function OpenBoard({ taskId, sessionId }: Ids) {
  const { t } = useTranslation();
  const isSmall = useOpenBoard((state) => state.isSmall);
  const { open, shrink, close } = useOpenBoard.getState();
  const { tile, board, place, setPlace } = useSmallWindow();
  const [isDragging, setIsDragging] = useState(false);
  const screen = useRef<HTMLDivElement>(null);
  useFollowTask({ taskId, sessionId });
  useCoverKandev(!isSmall, close);
  useEffect(() => {
    if (!isSmall) screen.current?.querySelector("input")?.focus();
  }, [isSmall]);

  // One element for both sizes: moving the page's frame in the document would load it again.
  return (
    <>
      {isSmall && <SmallWindowBackdrop tile={tile} />}
      <div
        key="board"
        ref={screen}
        role="dialog"
        aria-label={t("task:thinkingBoardTitle")}
        data-testid="thinking-board"
        className={cn(
          "fixed left-0 top-0 h-dvh w-screen origin-top-left overflow-hidden bg-background",
          isSmall ? "pointer-events-none z-40" : "z-50",
          !isDragging && "transition-[transform,border-radius] duration-300 ease-out",
          "motion-reduce:transition-none",
        )}
        style={
          isSmall
            ? {
                transform: `translate(${board.x}px, ${board.y}px) scale(${board.scale})`,
                borderRadius: 10 / board.scale,
                boxShadow: `0 ${8 / board.scale}px ${28 / board.scale}px rgb(0 0 0 / 0.25)`,
              }
            : { transform: "translate(0px, 0px) scale(1)", borderRadius: 0 }
        }
      >
        <BoardScreen
          taskId={taskId}
          sessionId={sessionId}
          isSmall={isSmall}
          onShrink={shrink}
          onClose={close}
        />
      </div>
      {isSmall && (
        <SmallWindowFrame
          tile={tile}
          place={place}
          onMove={setPlace}
          onDragging={setIsDragging}
          onGrow={() => open({ taskId, sessionId })}
          onClose={close}
        />
      )}
    </>
  );
}

/** The thinking board: over the whole of Kandev, or in a small window that stays between pages. */
export function ThinkingBoardHost() {
  const board = useOpenBoard((state) => state.board);
  if (!board) return null;
  return createPortal(<OpenBoard key={board.sessionId} {...board} />, document.body);
}
