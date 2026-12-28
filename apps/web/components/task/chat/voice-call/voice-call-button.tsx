"use client";

import { IconPhone, IconPhoneOff } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { Button } from "@kandev/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@kandev/ui/tooltip";
import { cn } from "@kandev/ui/lib/utils";
import { useSendVoiceCall, useVoiceCall, useVoiceCallAvailability } from "./use-voice-call";

type Props = { sessionId: string | null; taskId: string | null; hidden: boolean };

const REASON_KEYS = {
  notLocal: "task:voiceCallNotLocal",
  remoteExecutor: "task:voiceCallRemoteExecutor",
  notStarted: "task:voiceCallNotStarted",
} as const;

/** The phone button beside send: calls Claude, or ends the running call. */
export function VoiceCallButton({ sessionId, taskId, hidden }: Props) {
  if (hidden || !sessionId) return null;
  return <SessionVoiceCallButton sessionId={sessionId} taskId={taskId} />;
}

function SessionVoiceCallButton({
  sessionId,
  taskId,
}: {
  sessionId: string;
  taskId: string | null;
}) {
  const { t } = useTranslation();
  const availability = useVoiceCallAvailability(sessionId, taskId);
  const { record, isOnCall } = useVoiceCall(sessionId);
  const send = useSendVoiceCall(sessionId);
  if (availability.hidden) return null;

  const isWaiting = record?.state === "waiting";
  const isOn = isOnCall && !isWaiting;
  const reason = isOnCall ? undefined : availability.reason;
  let label = t("task:voiceCallStart");
  if (reason) label = t(REASON_KEYS[reason]);
  if (isWaiting) label = t("task:voiceCallWaits");
  if (isOn) label = t("task:voiceCallEnd");
  const isDisabled = Boolean(reason) || isWaiting;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <Button
            type="button"
            variant="outline"
            size="icon"
            data-testid="voice-call-button"
            aria-label={label}
            disabled={isDisabled}
            className={cn(
              "h-7 w-7 cursor-pointer",
              isOn &&
                "border-transparent bg-emerald-600 text-white hover:bg-emerald-600/90 hover:text-white dark:bg-emerald-600 dark:hover:bg-emerald-600/90",
              isWaiting && "border-amber-500/50 text-amber-500",
            )}
            onClick={() => void send(isOn ? "end" : "start")}
          >
            {isOn ? <IconPhoneOff className="h-4 w-4" /> : <IconPhone className="h-4 w-4" />}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
