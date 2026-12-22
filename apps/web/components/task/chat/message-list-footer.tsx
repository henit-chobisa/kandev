"use client";

import type { Message, TaskSessionState } from "@/lib/types/http";
import { useSessionComposerRecovery } from "./session-recovery-context";
import { AgentStatus } from "@/components/task/chat/messages/agent-status";
import { MessageRenderer } from "@/components/task/chat/message-renderer";
import { filterLaunchErrorMessages } from "./message-list-shared";
import { useLeadChat } from "./lead-chat/lead-chat-context";

type MessageListFooterProps = {
  sessionState?: TaskSessionState;
  sessionId: string | null;
  messages: Message[];
  isWorking?: boolean;
  footerActionMessages?: Message[];
  /** The task-owned launch card is rendering the current failure. */
  launchErrorOwned?: boolean;
  /** Stamp used to keep historical launch-only footer rows visible. */
  launchErrorStamp?: string;
  /** Timestamp used to identify unstamped synthetic rows from the active failure. */
  launchErrorOccurredAt?: string;
};

function isMissingBranchFailure(message: Message): boolean {
  const metadata = message.metadata as Record<string, unknown> | undefined;
  const actions = metadata?.actions;
  if (!Array.isArray(actions) || actions.length === 0) return false;
  return metadata?.failure_kind === "missing_pr_branch";
}

function isActionableFailure(message: Message): boolean {
  const metadata = message.metadata as Record<string, unknown> | undefined;
  return Array.isArray(metadata?.actions) && metadata.actions.length > 0;
}

function findCurrentActionableFailure(
  messages: Message[],
  footerActionMessages: Message[],
): Message | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    if (isActionableFailure(messages[index])) return messages[index];
  }
  return footerActionMessages.at(-1);
}

/** The composer's own recovery notice replaces the status row. */
function composerOwnsAgentStatus(owner: ReturnType<typeof useSessionComposerRecovery>): boolean {
  return Boolean(owner?.model || owner?.bootstrapSetupError);
}

/**
 * Footer rendered below the transcript rows: the agent status summary plus
 * any footer action messages (actionable failures / recovery), with
 * missing-branch recovery owning the failure presentation when present.
 */
export function MessageListFooter({
  sessionState,
  sessionId,
  messages,
  isWorking,
  footerActionMessages = [],
  launchErrorOwned = false,
  launchErrorStamp,
  launchErrorOccurredAt,
}: MessageListFooterProps) {
  const composerOwner = useSessionComposerRecovery(sessionId);
  // A lead/autopilot chat says what the agent is doing in its live line over
  // the composer; this row would repeat it. Failures still show here.
  const leadHidesStatus = useLeadChat() !== null && sessionState !== "FAILED";
  const composerOwnsStatus = composerOwnsAgentStatus(composerOwner);
  const currentActionableFailure = findCurrentActionableFailure(messages, footerActionMessages);
  const recoveryOwnsFailure =
    !launchErrorOwned &&
    sessionState === "FAILED" &&
    currentActionableFailure !== undefined &&
    isMissingBranchFailure(currentActionableFailure);
  const visibleFooterActionMessages = launchErrorOwned
    ? filterLaunchErrorMessages(footerActionMessages, true, launchErrorStamp, launchErrorOccurredAt)
    : footerActionMessages.filter(
        (message) =>
          !isMissingBranchFailure(message) || message.id === currentActionableFailure?.id,
      );
  return (
    <>
      {!composerOwnsStatus &&
        !leadHidesStatus &&
        !recoveryOwnsFailure &&
        !(launchErrorOwned && sessionState === "FAILED") && (
          <AgentStatus
            sessionState={sessionState}
            sessionId={sessionId}
            messages={messages}
            isWorking={isWorking}
          />
        )}
      {visibleFooterActionMessages.map((message) => (
        <MessageRenderer key={message.id} comment={message} isTaskDescription={false} />
      ))}
    </>
  );
}
