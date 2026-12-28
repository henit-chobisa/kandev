"use client";

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Tooltip, TooltipContent, TooltipTrigger } from "@kandev/ui/tooltip";
import { useVoiceCall } from "./use-voice-call";

/** Disables a session control while a call holds the session. */
export function VoiceCallLock({
  sessionId,
  children,
}: {
  sessionId: string | null;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const { isHolding } = useVoiceCall(sessionId);
  if (!isHolding) return children;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex cursor-not-allowed" data-testid="voice-call-lock">
          <span inert className="inline-flex opacity-50">
            {children}
          </span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{t("task:voiceCallLocked")}</TooltipContent>
    </Tooltip>
  );
}
