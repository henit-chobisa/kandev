"use client";

import { useState, type FormEvent } from "react";
import { IconArrowUp, IconX } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { Button } from "@kandev/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@kandev/ui/dialog";
import { Input } from "@kandev/ui/input";
import { VoiceCallApproval } from "@/components/task/chat/voice-call/voice-call-block";
import { VoiceCallButton } from "@/components/task/chat/voice-call/voice-call-button";
import { VoiceCallStrip } from "@/components/task/chat/voice-call/voice-call-strip";
import {
  useSendVoiceCall,
  useSessionMessages,
  useVoiceCall,
} from "@/components/task/chat/voice-call/use-voice-call";
import { useMessageHandler } from "@/hooks/use-message-handler";
import {
  hasPendingClarification,
  hasPendingPermissionRequest,
} from "@/lib/utils/pending-clarification";
import { useOpenBoard } from "./open-board";
import { useBoardPage } from "./use-board-page";

type Ids = { taskId: string; sessionId: string };

// The first release let browsers keep this page for a year; "?v=2" gets past that copy.
const PAGE = `${import.meta.env.BASE_URL}thinking-board/index.html?v=2`;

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

/** The agent waits for a yes or an answer that the board alone cannot show. */
function NeedsYou({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const { t } = useTranslation();
  const messages = useSessionMessages(sessionId);
  const { record, isOnCall } = useVoiceCall(sessionId);
  const send = useSendVoiceCall(sessionId);
  const approval = isOnCall
    ? record?.entries.findLast((entry) => entry.who === "approval" && !entry.decision)
    : undefined;
  if (approval) {
    return (
      <div className="w-96 max-w-full rounded-lg bg-background shadow-md">
        <VoiceCallApproval entry={approval} send={send} />
      </div>
    );
  }
  if (!hasPendingPermissionRequest(messages) && !hasPendingClarification(messages)) return null;
  return (
    <div
      role="status"
      className="flex items-center gap-2 rounded-lg border bg-background px-3 py-1.5 text-sm shadow-md"
    >
      {t("task:thinkingBoardNeedsYou")}
      <Button type="button" size="sm" className="h-7 cursor-pointer" onClick={onClose}>
        {t("task:thinkingBoardAnswerInChat")}
      </Button>
    </div>
  );
}

function BoardScreen({ taskId, sessionId, onClose }: Ids & { onClose: () => void }) {
  const { t } = useTranslation();
  const { frame, look, hasFailed, showAsked } = useBoardPage({ taskId, sessionId });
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
        className="pointer-events-none absolute inset-0 h-full w-full border-0"
      />
      <div className="absolute right-6 top-5 flex max-w-[calc(100%-3rem)] flex-col items-end gap-2">
        <div className="flex items-center gap-1.5">
          {!isOnCall && <AskForm taskId={taskId} sessionId={sessionId} onAsked={showAsked} />}
          <VoiceCallButton sessionId={sessionId} taskId={taskId} hidden={isOnCall} />
          {isOnCall && <VoiceCallStrip sessionId={sessionId} />}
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
        <NeedsYou sessionId={sessionId} onClose={onClose} />
      </div>
    </>
  );
}

/** The thinking board, over the whole of Kandev, while it is open for this session. */
export function ThinkingBoard({
  taskId,
  sessionId,
}: {
  taskId: string | null;
  sessionId: string | null;
}) {
  const { t } = useTranslation();
  const isOpen = useOpenBoard((state) => sessionId !== null && state.sessionId === sessionId);
  const close = useOpenBoard((state) => state.close);
  if (!taskId || !sessionId) return null;
  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && close()}>
      <DialogContent
        showCloseButton={false}
        enterConfirms={false}
        aria-describedby={undefined}
        data-testid="thinking-board"
        className="inset-0 block h-dvh w-screen max-w-none translate-x-0 translate-y-0 overflow-hidden rounded-none border-0 bg-background p-0 data-open:zoom-in-100 data-closed:zoom-out-100 sm:max-w-none"
      >
        <DialogTitle className="sr-only">{t("task:thinkingBoardTitle")}</DialogTitle>
        <BoardScreen taskId={taskId} sessionId={sessionId} onClose={close} />
      </DialogContent>
    </Dialog>
  );
}
