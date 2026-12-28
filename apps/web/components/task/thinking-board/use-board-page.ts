"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "@/components/state-provider";
import { useTheme } from "@/components/theme/app-theme";
import { latestVoiceCall } from "@/components/task/chat/voice-call/record";
import { useSessionMessages } from "@/components/task/chat/voice-call/use-voice-call";
import { onThinkingBoardUpdate } from "@/lib/thinking-board/updates";
import type { ThinkingBoards } from "@/lib/types/thinking-board";
import { getWebSocketClient } from "@/lib/ws/connection";
import { createBoardFeed, type BoardPageMessage } from "./board-feed";

/** The server forgets an open board after 150 s, so a closed laptop does not leave it open. */
const RENEW_MS = 45_000;

type Ids = { taskId: string; sessionId: string };

function setBoardOpen({ taskId, sessionId }: Ids, open: boolean) {
  return getWebSocketClient()?.request("thinking_board.set_open", {
    task_id: taskId,
    session_id: sessionId,
    open,
  });
}

/** Tells the server that the board is on screen, and reads it again after a lost connection. */
function useServerBoard(
  { taskId, sessionId }: Ids,
  isReady: boolean,
  post: (message: BoardPageMessage) => void,
) {
  const isConnected = useAppStore((state) => state.connection.status === "connected");
  const [hasFailed, setHasFailed] = useState(false);

  useEffect(() => {
    if (!isReady || !isConnected) return;
    let isCurrent = true;
    const load = async () => {
      try {
        await setBoardOpen({ taskId, sessionId }, true);
        const reply = await getWebSocketClient()?.request<{ boards: ThinkingBoards }>(
          "thinking_board.get",
          { task_id: taskId },
        );
        if (!isCurrent) return;
        if (reply) post({ type: "boards", boards: reply.boards });
        setHasFailed(!reply);
      } catch (error) {
        console.error("Failed to open the thinking board:", error);
        if (isCurrent) setHasFailed(true);
      }
    };
    void load();
    const renew = setInterval(() => {
      setBoardOpen({ taskId, sessionId }, true)?.catch(() => undefined);
    }, RENEW_MS);
    return () => {
      isCurrent = false;
      clearInterval(renew);
    };
  }, [taskId, sessionId, isReady, isConnected, post]);

  useEffect(
    () => () => {
      setBoardOpen({ taskId, sessionId }, false)?.catch(() => undefined);
    },
    [taskId, sessionId],
  );
  return hasFailed;
}

/** Connects the board page in the frame to the session. */
export function useBoardPage({ taskId, sessionId }: Ids) {
  const { t } = useTranslation();
  const { resolvedTheme } = useTheme();
  const look = resolvedTheme === "dark" ? "dark" : "light";
  const frame = useRef<HTMLIFrameElement>(null);
  const [isReady, setIsReady] = useState(false);
  const post = useCallback((message: BoardPageMessage) => {
    frame.current?.contentWindow?.postMessage(message, window.location.origin);
  }, []);
  const feed = useMemo(() => createBoardFeed(post), [post]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      if (event.origin === window.location.origin && event.data?.type === "ready") setIsReady(true);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    if (!isReady) return;
    post({
      type: "words",
      words: {
        ask: t("task:thinkingBoardEmptyTitle"),
        hint: t("task:thinkingBoardEmptyHint"),
        idle: t("task:thinkingBoardQuiet"),
        listen: t("task:thinkingBoardListening"),
        think: t("task:thinkingBoardThinking"),
        talk: t("task:thinkingBoardTalking"),
        thinking: t("task:thinkingBoardThinkingCaption"),
      },
    });
  }, [isReady, post, t]);

  useEffect(() => {
    if (isReady) post({ type: "look", look });
  }, [isReady, post, look]);

  const hasFailed = useServerBoard({ taskId, sessionId }, isReady, post);

  useEffect(
    () =>
      onThinkingBoardUpdate((update) => {
        if (isReady && update.task_id === taskId) feed.changed(update);
      }),
    [isReady, taskId, feed],
  );

  const messages = useSessionMessages(sessionId);
  const isWorking = useAppStore((state) => {
    const session = state.taskSessions.items[sessionId]?.state;
    return session === "RUNNING" || session === "STARTING";
  });
  useEffect(() => {
    if (isReady) feed.session({ messages, isWorking, call: latestVoiceCall(messages) });
  }, [isReady, feed, messages, isWorking]);

  return { frame, look, hasFailed, showAsked: feed.asked };
}
