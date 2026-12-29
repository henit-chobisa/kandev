"use client";

import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "@/components/state-provider";
import { findTaskInSnapshots } from "@/lib/kanban/find-task";
import type { ThinkingBoards } from "@/lib/types/thinking-board";
import { getWebSocketClient } from "@/lib/ws/connection";
import { requestFileContent } from "@/lib/ws/workspace-files";
import { pictureFiles, withLiveCards, type BoardPicture } from "./live-cards";

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
};

async function readPicture(sessionId: string, file: string): Promise<BoardPicture | null> {
  const client = getWebSocketClient();
  const extension = file.split(".").pop()?.toLowerCase() ?? "";
  const isPage = extension === "html" || extension === "htm";
  if (!client || !(isPage || IMAGE_TYPES[extension])) return null;
  const { content, is_binary: isBinary, error } = await requestFileContent(client, sessionId, file);
  if (error || !content) return null;
  if (isPage) return isBinary ? null : { html: content };
  const data = isBinary ? `;base64,${content}` : `,${encodeURIComponent(content)}`;
  return { src: `data:${IMAGE_TYPES[extension]}${data}` };
}

/** Reads the pictures again with every drawing: a mockup changes under the same name. */
function usePictures(sessionId: string, boards: ThinkingBoards | null) {
  const { t } = useTranslation();
  const [pictures, setPictures] = useState<Record<string, BoardPicture>>({});
  useEffect(() => {
    if (!boards) return;
    let isCurrent = true;
    for (const file of pictureFiles(boards)) {
      const load = async () => {
        const picture = await readPicture(sessionId, file).catch(() => null);
        if (!isCurrent) return;
        const shown = picture ?? { failed: t("task:thinkingBoardPictureFailed", { file }) };
        setPictures((old) => ({ ...old, [file]: shown }));
      };
      void load();
    }
    return () => {
      isCurrent = false;
    };
  }, [boards, sessionId, t]);
  return pictures;
}

/** Puts the present state of tasks, pull requests and pictures on the cards that stand for them. */
export function useLiveCards(
  { taskId, sessionId }: { taskId: string; sessionId: string },
  boards: ThinkingBoards | null,
): (boards: ThinkingBoards) => ThinkingBoards {
  const { t } = useTranslation();
  const tasks = useAppStore((state) => state.kanban.tasks);
  const steps = useAppStore((state) => state.kanban.steps);
  const snapshots = useAppStore((state) => state.kanbanMulti.snapshots);
  const prsByTask = useAppStore((state) => state.taskPRs.byTaskId);
  const pictures = usePictures(sessionId, boards);
  return useCallback(
    (drawn: ThinkingBoards) =>
      withLiveCards(drawn, {
        taskId,
        findTask: (id) => {
          const task = findTaskInSnapshots(id, snapshots, tasks);
          if (!task) return null;
          const known = [...steps, ...Object.values(snapshots).flatMap((item) => item.steps)];
          return { task, stepTitle: known.find((step) => step.id === task.workflowStepId)?.title };
        },
        prsOfTask: (id) => prsByTask[id] ?? [],
        findPR: (url) =>
          Object.values(prsByTask)
            .flat()
            .find((pr) => pr.pr_url === url.replace(/\/$/, "")),
        pictures,
        words: (key) => t(key as "task:statusTodo"),
      }),
    [tasks, steps, snapshots, prsByTask, pictures, taskId, t],
  );
}
