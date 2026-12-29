"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "@/components/state-provider";
import { useTheme } from "@/components/theme/app-theme";
import { latestVoiceCall } from "@/components/task/chat/voice-call/record";
import { useSessionMessages } from "@/components/task/chat/voice-call/use-voice-call";
import { onThinkingBoardUpdate } from "@/lib/thinking-board/updates";
import type { ThinkingBoards } from "@/lib/types/thinking-board";
import { getWebSocketClient } from "@/lib/ws/connection";
import { createBoardFeed, type BoardPageMessage } from "./board-feed";
import { useLiveCards } from "./use-live-cards";

/** The server forgets an open board after 150 s, so a closed laptop does not leave it open. */
const RENEW_MS = 45_000;

type Ids = { taskId: string; sessionId: string };
/** A card the person clicked: a task of Kandev or a web page. */
export type OpenedCard = { task?: string; url?: string };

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

/** Posts to the page. Boards go out with live cards, and again when what they show changes. */
function usePost({ taskId, sessionId }: Ids, frame: RefObject<HTMLIFrameElement | null>) {
  const [boards, setBoards] = useState<ThinkingBoards | null>(null);
  const withLive = useLiveCards({ taskId, sessionId }, boards);
  const latestWithLive = useRef(withLive);
  const sent = useRef("");
  const send = useCallback(
    (message: BoardPageMessage) => {
      frame.current?.contentWindow?.postMessage(message, window.location.origin);
    },
    [frame],
  );
  const sendBoards = useCallback(
    (boards: ThinkingBoards, how: { wiped?: boolean; live?: boolean }) => {
      sent.current = JSON.stringify(boards);
      send({ type: "boards", boards, ...how });
    },
    [send],
  );
  useEffect(() => {
    latestWithLive.current = withLive;
    if (!boards) return;
    const live = withLive(boards);
    if (JSON.stringify(live) !== sent.current) sendBoards(live, { live: true });
  }, [boards, withLive, sendBoards]);
  return useCallback(
    (message: BoardPageMessage) => {
      if (message.type !== "boards") return send(message);
      // Sent at once: the steps of a walk come right behind it.
      sendBoards(latestWithLive.current(message.boards), { wiped: message.wiped });
      setBoards(message.boards);
    },
    [send, sendBoards],
  );
}

/** Connects the board page in the frame to the session. */
export function useBoardPage({ taskId, sessionId }: Ids, onOpen: (card: OpenedCard) => void) {
  const { t } = useTranslation();
  const { resolvedTheme } = useTheme();
  const look = resolvedTheme === "dark" ? "dark" : "light";
  const frame = useRef<HTMLIFrameElement>(null);
  const [isReady, setIsReady] = useState(false);
  const post = usePost({ taskId, sessionId }, frame);
  const feed = useMemo(() => createBoardFeed(post), [post]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow) return;
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "ready") setIsReady(true);
      if (event.data?.type === "open") onOpen(event.data);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [onOpen]);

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
