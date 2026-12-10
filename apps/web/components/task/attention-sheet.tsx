"use client";

import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@kandev/ui/button";
import { Drawer, DrawerContent } from "@kandev/ui/drawer";
import { usePathname, useRouter, useSearchParams } from "@/lib/routing/client-router";
import {
  askState,
  findPermissionMessage,
  parseAttention,
  withoutAttention,
  type AttentionIntent,
} from "@/lib/pwa/attention";
import type { Message, Task } from "@/lib/types/http";
import { summarizePermissionAction } from "./chat/messages/permission-action-summary";
import { useResolvedPermission } from "./chat/messages/use-permission-handlers";
import { DoneAttention, QuestionAttention, StalledAttention } from "./attention-sheet-asks";
import {
  AlreadyHandled,
  SHEET_BUTTON_CLASS,
  SheetHeading,
  SheetLoading,
  useAnsweredClose,
  useSessionMessages,
} from "./attention-sheet-parts";

type AttentionSheetProps = {
  task: Task | null;
  taskId: string;
  sessionId: string | null;
};

/**
 * The landing of a push notification tap: `/t/<id>?attention=…` opens a bottom
 * sheet that answers the ask in one tap. Closing it drops the query, so a
 * reload or a back step never reopens it.
 */
export function AttentionSheet({ task, taskId, sessionId }: AttentionSheetProps) {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const intent = useMemo(() => parseAttention(searchParams), [searchParams]);
  const resolvedSessionId =
    searchParams.get("sessionId") ?? sessionId ?? task?.primary_session_id ?? null;
  const close = useCallback(() => {
    router.replace(withoutAttention(pathname, searchParams), { scroll: false });
  }, [pathname, router, searchParams]);

  if (!intent) return null;
  return (
    <Drawer open onOpenChange={(open) => !open && close()}>
      <DrawerContent data-testid="attention-sheet" data-attention={intent.kind}>
        <div className="flex flex-col gap-3 px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2">
          <AttentionBody
            intent={intent}
            task={task}
            taskId={taskId}
            sessionId={resolvedSessionId}
            onDone={close}
          />
        </div>
      </DrawerContent>
    </Drawer>
  );
}

type BodyProps = {
  intent: AttentionIntent;
  task: Task | null;
  taskId: string;
  sessionId: string | null;
  onDone: () => void;
};

function AttentionBody({ intent, task, taskId, sessionId, onDone }: BodyProps) {
  switch (intent.kind) {
    case "permission":
      return <PermissionAttention intent={intent} sessionId={sessionId} onDone={onDone} />;
    case "question":
      return <QuestionAttention intent={intent} sessionId={sessionId} onDone={onDone} />;
    case "done":
      return <DoneAttention task={task} taskId={taskId} onDone={onDone} />;
    default:
      return (
        <StalledAttention
          failed={intent.kind === "failed"}
          task={task}
          taskId={taskId}
          sessionId={sessionId}
          onDone={onDone}
        />
      );
  }
}

type PermissionAttentionProps = {
  intent: Extract<AttentionIntent, { kind: "permission" }>;
  sessionId: string | null;
  onDone: () => void;
};

function PermissionAttention({ intent, sessionId, onDone }: PermissionAttentionProps) {
  const { messages, loaded } = useSessionMessages(sessionId);
  const state = askState(intent, messages, loaded);
  const { acted, markActed } = useAnsweredClose(state, onDone);
  const message = findPermissionMessage(messages, intent.pendingId);
  if (state === "loading") return <SheetLoading />;
  if (state === "handled" && !acted) return <AlreadyHandled onDone={onDone} />;
  if (!message) return <SheetLoading />;
  return <PermissionChoices message={message} onAct={markActed} onDone={onDone} />;
}

function PermissionChoices({
  message,
  onAct,
  onDone,
}: {
  message: Message;
  onAct: () => void;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const permission = useResolvedPermission(message);
  const title = message.content || t("task:permissionRequired");
  const summary = summarizePermissionAction(permission.permissionMetadata?.action_details, title);
  if (permission.isUnavailable) return <AlreadyHandled onDone={onDone} />;
  const act = (run: () => void) => () => {
    onAct();
    run();
  };
  return (
    <div className="flex flex-col gap-3" data-testid="attention-permission">
      <SheetHeading title={t("task:approveThisAction")} />
      <div className="rounded-md border border-border bg-muted/40 px-3 py-2">
        <div className="font-mono text-sm text-amber-700 dark:text-amber-400">{title}</div>
        {summary ? (
          <div className="mt-1 font-mono text-xs text-muted-foreground break-all line-clamp-4">
            {summary}
          </div>
        ) : null}
      </div>
      {permission.offeredChoices.length > 0 ? (
        permission.offeredChoices.map((choice) => (
          <Button
            key={choice.option_id}
            variant="outline"
            className={SHEET_BUTTON_CLASS}
            disabled={permission.isResponding}
            onClick={act(() => permission.handleOfferedChoice(choice.option_id))}
          >
            {choice.label}
          </Button>
        ))
      ) : (
        <>
          <Button
            className={SHEET_BUTTON_CLASS}
            disabled={permission.isResponding}
            onClick={act(permission.handleApprove)}
            data-testid="attention-approve"
          >
            {t("task:pushAttentionApproveOnce")}
          </Button>
          {permission.hasAllowAlways ? (
            <Button
              variant="outline"
              className={SHEET_BUTTON_CLASS}
              disabled={permission.isResponding}
              onClick={act(permission.handleAllowAlways)}
            >
              {t("task:pushAttentionApproveAlways")}
            </Button>
          ) : null}
          <Button
            variant="destructive"
            className={SHEET_BUTTON_CLASS}
            disabled={permission.isResponding}
            onClick={act(permission.handleReject)}
            data-testid="attention-deny"
          >
            {t("task:deny")}
          </Button>
        </>
      )}
    </div>
  );
}
