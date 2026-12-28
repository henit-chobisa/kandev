"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  IconAlertTriangle,
  IconLogin,
  IconMicrophone,
  IconMicrophoneOff,
  IconPhone,
  IconPhoneOff,
} from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription } from "@kandev/ui/alert";
import { Button } from "@kandev/ui/button";
import { cn } from "@kandev/ui/lib/utils";
import { AgentLoginDialog } from "@/components/settings/agent-login-dialog";
import TaskLink from "@/components/routing/task-link";
import { getWebSocketClient } from "@/lib/ws/connection";
import type { Message } from "@/lib/types/http";
import { isVoiceCallOpen, latestVoiceCall, type VoiceCallRecord } from "./record";
import {
  useSendVoiceCall,
  useSessionMessages,
  useVoiceCallUI,
  type SendVoiceCall,
  type VoiceCallError,
} from "./use-voice-call";
import "./voice-call.css";

type Tone = "plain" | "warn" | "error";

const TONES: Record<Tone, string> = {
  plain: "bg-muted",
  warn: "border-amber-500/40 bg-amber-500/10",
  error: "border-destructive/40 bg-destructive/10",
};

function Strip({ tone, label, children }: { tone: Tone; label: ReactNode; children?: ReactNode }) {
  return (
    <Alert
      role="status"
      data-testid="voice-call-strip"
      className={cn("flex flex-wrap items-center gap-2 px-3 py-1.5 text-foreground", TONES[tone])}
    >
      <AlertDescription className="flex min-w-0 flex-1 items-center gap-2 font-medium text-foreground">
        {label}
      </AlertDescription>
      <div className="ml-auto flex items-center gap-1.5">{children}</div>
    </Alert>
  );
}

function StripButton({
  icon,
  children,
  variant = "outline",
  onClick,
}: {
  icon?: ReactNode;
  children: ReactNode;
  variant?: "default" | "outline" | "ghost" | "destructive";
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={variant}
      className="h-7 cursor-pointer"
      onClick={onClick}
    >
      {icon}
      {children}
    </Button>
  );
}

function CallClock({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000)) || 0;
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    <span className="tabular-nums text-muted-foreground">
      {pad(Math.floor(seconds / 60))}:{pad(seconds % 60)}
    </span>
  );
}

function LiveLevel({ muted }: { muted: boolean }) {
  return (
    <span className={cn("voice-call-level", muted && "voice-call-level-muted")} aria-hidden>
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

function EndButton({ send }: { send: SendVoiceCall }) {
  const { t } = useTranslation();
  return (
    <StripButton
      variant="destructive"
      icon={<IconPhoneOff className="h-3.5 w-3.5" />}
      onClick={() => void send("end")}
    >
      {t("task:voiceCallEndShort")}
    </StripButton>
  );
}

function LiveStrip({ record, send }: { record: VoiceCallRecord; send: SendVoiceCall }) {
  const { t } = useTranslation();
  const { muted } = record;
  const Mic = muted ? IconMicrophoneOff : IconMicrophone;
  return (
    <Strip
      tone="plain"
      label={
        <>
          <LiveLevel muted={muted} />
          {muted ? t("task:voiceCallMuted") : t("task:voiceCallOn")}
          <CallClock since={record.started_at} />
        </>
      }
    >
      <StripButton
        icon={<Mic className="h-3.5 w-3.5" />}
        onClick={() => void send("mute", { muted: !muted })}
      >
        {muted ? t("task:voiceCallUnmute") : t("task:voiceCallMute")}
      </StripButton>
      <EndButton send={send} />
    </Strip>
  );
}

function stopTurn(sessionId: string) {
  getWebSocketClient()
    ?.request("agent.cancel", { session_id: sessionId }, 15_000)
    .catch((error: unknown) => console.error("Failed to cancel agent turn:", error));
}

/** The strip of a call that has not ended yet. */
function OpenStrip({
  record,
  sessionId,
  send,
}: {
  record: VoiceCallRecord;
  sessionId: string;
  send: SendVoiceCall;
}) {
  const { t } = useTranslation();
  if (record.state === "live") return <LiveStrip record={record} send={send} />;
  if (record.state === "waiting") {
    return (
      <Strip
        tone="warn"
        label={
          <>
            <IconPhone className="h-3.5 w-3.5" />
            {t("task:voiceCallStartsAfterStep")}
          </>
        }
      >
        <StripButton variant="ghost" onClick={() => void send("cancel_wait")}>
          {t("common:cancel")}
        </StripButton>
      </Strip>
    );
  }
  if (record.state === "connecting") {
    return (
      <Strip
        tone="plain"
        label={
          <>
            <span className="size-2 rounded-full bg-amber-500" aria-hidden />
            {t("task:voiceCallConnecting")}
          </>
        }
      >
        <EndButton send={send} />
      </Strip>
    );
  }
  if (record.state === "finishing") {
    return (
      <Strip tone="plain" label={t("task:voiceCallFinishing")}>
        <StripButton onClick={() => stopTurn(sessionId)}>{t("task:voiceCallStop")}</StripButton>
      </Strip>
    );
  }
  return <Strip tone="plain" label={t("task:voiceCallEnding")} />;
}

type ProblemProps = {
  error: VoiceCallError;
  send: SendVoiceCall;
  onClose: () => void;
};

/** Why a call could not start or ended badly, with one way out. */
function ProblemStrip({ error, send, onClose }: ProblemProps) {
  const { t } = useTranslation();
  const [isSigningIn, setSigningIn] = useState(false);
  const close = (
    <StripButton variant="ghost" onClick={onClose}>
      {t("common:close")}
    </StripButton>
  );
  if (error.code === "signin") {
    return (
      <Strip
        tone="error"
        label={
          <>
            <IconLogin className="h-3.5 w-3.5 shrink-0" />
            {t("task:voiceCallSignIn")}
          </>
        }
      >
        <StripButton variant="default" onClick={() => setSigningIn(true)}>
          {t("task:voiceCallSignInAction")}
        </StripButton>
        {close}
        <AgentLoginDialog
          open={isSigningIn}
          onOpenChange={setSigningIn}
          agentName="claude-acp"
          onLoginSuccess={onClose}
        />
      </Strip>
    );
  }
  if (error.code === "mic") {
    return (
      <Strip
        tone="error"
        label={
          <>
            <IconMicrophoneOff className="h-3.5 w-3.5 shrink-0" />
            {t("task:voiceCallMicBlocked")}
          </>
        }
      >
        <StripButton variant="default" onClick={() => void send("open_mic_settings")}>
          {t("task:voiceCallOpenSettings")}
        </StripButton>
        {close}
      </Strip>
    );
  }
  return (
    <Strip
      tone="error"
      label={
        <>
          <IconAlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {error.code === "dropped" ? t("task:voiceCallDropped") : error.text}
        </>
      }
    >
      {error.code === "dropped" && (
        <StripButton
          variant="default"
          icon={<IconPhone className="h-3.5 w-3.5" />}
          onClick={() => void send("start")}
        >
          {t("task:voiceCallAgain")}
        </StripButton>
      )}
      {error.code === "busy_elsewhere" && error.otherTaskId && (
        <Button asChild size="sm" variant="outline" className="h-7 cursor-pointer">
          <TaskLink taskId={error.otherTaskId}>{t("task:voiceCallOpenOtherTask")}</TaskLink>
        </Button>
      )}
      {close}
    </Strip>
  );
}

/** An ended call's problem stays until it is closed or the owner writes again. */
function hasWrittenSince(messages: readonly Message[], endedAt: string | undefined) {
  const ended = Date.parse(endedAt ?? "");
  return messages.some(
    (message) => message.author_type === "user" && Date.parse(message.created_at) > ended,
  );
}

/** Call state above the composer. */
export function VoiceCallStrip({ sessionId }: { sessionId: string | null }) {
  if (!sessionId) return null;
  return <SessionVoiceCallStrip sessionId={sessionId} />;
}

function SessionVoiceCallStrip({ sessionId }: { sessionId: string }) {
  const messages = useSessionMessages(sessionId);
  const record = latestVoiceCall(messages);
  const send = useSendVoiceCall(sessionId);
  const error = useVoiceCallUI((state) => state.errors[sessionId]);
  const dismissed = useVoiceCallUI((state) => (record ? state.dismissed[record.call_id] : false));
  const { setError, dismiss } = useVoiceCallUI.getState();

  if (error) {
    return <ProblemStrip error={error} send={send} onClose={() => setError(sessionId)} />;
  }
  if (record && isVoiceCallOpen(record)) {
    return <OpenStrip record={record} sessionId={sessionId} send={send} />;
  }
  if (!record?.problem || dismissed || hasWrittenSince(messages, record.ended_at)) return null;
  return (
    <ProblemStrip
      error={{ code: record.problem, text: record.problem_text ?? "" }}
      send={send}
      onClose={() => dismiss(record.call_id)}
    />
  );
}
