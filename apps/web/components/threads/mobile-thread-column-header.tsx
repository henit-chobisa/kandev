"use client";

import { IconArrowsMaximize, IconChevronDown } from "@tabler/icons-react";
import { Button } from "@kandev/ui/button";
import { useTranslation } from "react-i18next";
import type { ActiveThread } from "@/lib/threads/active-threads";
import type { ThreadStatus } from "@/lib/threads/thread-session-status";
import type { TaskSession } from "@/lib/types/http";
import { ThreadSessionStatusIcon, ThreadSessionSwitcher } from "./thread-session-switcher";
import { ThreadTaskMenuButton } from "./thread-task-actions";

export type MobileThreadNavigation = {
  onChoose: () => void;
};

export function MobileThreadColumnHeader({
  thread,
  status,
  sessions,
  selectedSessionId,
  onSelectSession,
  onOpenTask,
  navigation,
  isMotionVisible = true,
}: {
  thread: ActiveThread;
  status: ThreadStatus;
  sessions: readonly TaskSession[];
  selectedSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onOpenTask: (taskId: string) => void;
  navigation: MobileThreadNavigation;
  isMotionVisible?: boolean;
}) {
  const { t } = useTranslation();
  return (
    // One row: status, title, then the thread's controls. The status keeps its word as the
    // icon's label, so the header takes one line instead of two.
    <header className="min-w-0 shrink-0 border-b px-2 py-1">
      <div className="flex min-w-0 items-center gap-0.5">
        <span
          className="flex shrink-0 items-center pl-1.5"
          title={t(status.labelKey)}
          data-testid="thread-mobile-status"
        >
          <ThreadSessionStatusIcon
            status={status}
            label={t(status.labelKey)}
            testId={`thread-status-${status.kind}`}
            ownerVisible={isMotionVisible}
          />
        </span>
        <Button
          variant="ghost"
          className="h-11 min-w-0 flex-1 cursor-pointer justify-start gap-1.5 px-2 text-left"
          onClick={navigation.onChoose}
          aria-label={t("threads:chooseThreadLabel", { title: thread.title })}
          aria-haspopup="dialog"
          data-testid="thread-picker-trigger"
        >
          <span
            className="min-w-0 truncate text-[15px] font-medium leading-snug"
            data-testid="thread-mobile-title"
          >
            {thread.title}
          </span>
          <IconChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
        </Button>
        <ThreadSessionSwitcher
          sessions={sessions}
          selectedSessionId={selectedSessionId}
          onSelect={onSelectSession}
        />
        <Button
          variant="ghost"
          size="icon"
          className="h-11 w-11 shrink-0 cursor-pointer"
          aria-label={t("threads:openTask")}
          onClick={() => onOpenTask(thread.taskId)}
        >
          <IconArrowsMaximize className="h-4 w-4" />
        </Button>
        <ThreadTaskMenuButton taskId={thread.taskId} />
      </div>
    </header>
  );
}
