"use client";

import { useMemo, useRef } from "react";
import { useAppStore } from "@/components/state-provider";
import { ClarificationPanelSection } from "@/components/task/chat/clarification-panel-section";
import { PermissionRequestMessage } from "@/components/task/chat/messages/permission-request-message";
import { VoiceCallApproval } from "@/components/task/chat/voice-call/voice-call-block";
import {
  useSendVoiceCall,
  useSessionMessages,
  useVoiceCall,
} from "@/components/task/chat/voice-call/use-voice-call";
import { useLateClarificationMessage } from "@/hooks/use-late-clarification-message";
import type { Message } from "@/lib/types/http";
import {
  clarificationTurnIdForSession,
  findPendingClarificationGroup,
  isPendingPermissionMessage,
} from "@/lib/utils/pending-clarification";

const PANEL = "w-[34rem] max-w-full rounded-lg border bg-background shadow-md";

function useQuestions(sessionId: string): Message[] {
  const messages = useSessionMessages(sessionId);
  const session = useAppStore((state) => state.taskSessions.items[sessionId]);
  const turns = useAppStore((state) => state.turns.bySession[sessionId]);
  return useMemo(
    () =>
      findPendingClarificationGroup(messages, {
        currentTurnId: clarificationTurnIdForSession(session?.state, turns),
        pendingAction: session?.pending_action,
      }),
    [messages, session?.state, session?.pending_action, turns],
  );
}

function Questions({ questions, sessionId }: { questions: Message[]; sessionId: string }) {
  const scope = useRef<HTMLDivElement>(null);
  const lateAnswer = useLateClarificationMessage(questions[0]);
  const isDisconnected = useAppStore(
    (state) => state.taskSessions.items[sessionId]?.pending_action === null,
  );
  return (
    <div ref={scope} className={PANEL} data-testid="thinking-board-questions">
      <ClarificationPanelSection
        pending
        messages={questions}
        onResolved={() => {}}
        agentDisconnected={isDisconnected}
        shortcutScopeRef={scope}
        initialMaxHeightVh={60}
        onLateAnswer={lateAnswer.send}
        lateAnswerState={lateAnswer.state}
      />
    </div>
  );
}

/** Everything the agent waits for, answered here: a yes, a permission or its questions. */
export function NeedsYou({ sessionId }: { sessionId: string }) {
  const messages = useSessionMessages(sessionId);
  const { record, isOnCall } = useVoiceCall(sessionId);
  const send = useSendVoiceCall(sessionId);
  const questions = useQuestions(sessionId);
  const approval = isOnCall
    ? record?.entries.findLast((entry) => entry.who === "approval" && !entry.decision)
    : undefined;
  const permissions = messages.filter(isPendingPermissionMessage);
  return (
    <>
      {approval && (
        <div className="w-96 max-w-full rounded-lg bg-background shadow-md">
          <VoiceCallApproval entry={approval} send={send} />
        </div>
      )}
      {permissions.map((permission) => (
        <div key={permission.id} className={`${PANEL} p-3`} data-testid="thinking-board-permission">
          <PermissionRequestMessage comment={permission} />
        </div>
      ))}
      {questions.length > 0 && <Questions questions={questions} sessionId={sessionId} />}
    </>
  );
}
