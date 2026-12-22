"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@kandev/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@kandev/ui/select";
import type { SleepInhibitionPatch, SleepInhibitionResponse } from "@/lib/types/system";
import { SleepInhibitionLidControl, lidKeepsAwake } from "./sleep-inhibition-lid";

const GRACE_CHOICES = [5, 15, 30, 60];
const AWAY_HOURS = [1, 3, 8];
const DEFAULT_GRACE_MINUTES = 15;

function clockTime(iso: string | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function awayActive(snapshot: SleepInhibitionResponse): boolean {
  const until = snapshot.settings.away_until;
  return Boolean(until) && new Date(until as string).getTime() > Date.now();
}

/** What holds the host awake right now, in one line. */
export function SleepInhibitionHoldLine({ snapshot }: { snapshot: SleepInhibitionResponse }) {
  const { t } = useTranslation();
  const time = clockTime(snapshot.status.hold_until);
  let text = "";
  if (snapshot.status.reason === "work") text = t("settings:sleepInhibitionHeldWork");
  if (snapshot.status.reason === "grace") text = t("settings:sleepInhibitionHeldGrace", { time });
  if (snapshot.status.reason === "away") text = t("settings:sleepInhibitionHeldAway", { time });
  if (!text) return null;
  return (
    <p data-testid="sleep-inhibition-hold" className="text-muted-foreground">
      {text}
    </p>
  );
}

/**
 * The grace period after work ends, and the away hold that keeps the host
 * awake with no work so work can start from a phone later. Both apply at once.
 */
export function SleepInhibitionHoldControls({
  snapshot,
  canEdit,
  patch,
}: {
  snapshot: SleepInhibitionResponse;
  canEdit: boolean;
  patch: (change: SleepInhibitionPatch) => Promise<SleepInhibitionResponse>;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const send = async (change: SleepInhibitionPatch) => {
    setBusy(true);
    setFailed(false);
    try {
      await patch(change);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const grace = snapshot.settings.grace_minutes || DEFAULT_GRACE_MINUTES;
  const away = awayActive(snapshot);
  const disabled = !canEdit || busy;
  return (
    <div className="space-y-3" data-testid="sleep-inhibition-hold-controls">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm">{t("settings:sleepInhibitionGraceLabel")}</p>
          <p className="text-xs text-muted-foreground">
            {t("settings:sleepInhibitionGraceDescription")}
          </p>
        </div>
        <Select
          value={String(grace)}
          disabled={disabled}
          onValueChange={(value) => void send({ grace_minutes: Number(value) })}
        >
          <SelectTrigger className="w-28" data-testid="sleep-inhibition-grace">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {GRACE_CHOICES.map((minutes) => (
              <SelectItem key={minutes} value={String(minutes)}>
                {t("settings:sleepInhibitionMinutes", { minutes })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm">{t("settings:sleepInhibitionAwayLabel")}</p>
          <p className="text-xs text-muted-foreground">
            {away
              ? t("settings:sleepInhibitionAwayUntil", {
                  time: clockTime(snapshot.settings.away_until),
                })
              : t("settings:sleepInhibitionAwayDescription")}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          {away ? (
            <Button
              variant="outline"
              size="sm"
              disabled={disabled}
              data-testid="sleep-inhibition-away-cancel"
              onClick={() => void send({ away_minutes: 0 })}
            >
              {t("settings:sleepInhibitionAwayCancel")}
            </Button>
          ) : (
            AWAY_HOURS.map((hours) => (
              <Button
                key={hours}
                variant="outline"
                size="sm"
                disabled={disabled}
                data-testid={`sleep-inhibition-away-${hours}h`}
                onClick={() => void send({ away_minutes: hours * 60 })}
              >
                {t("settings:sleepInhibitionAwayHours", { hours })}
              </Button>
            ))
          )}
        </div>
      </div>
      <SleepInhibitionLidControl snapshot={snapshot} canEdit={canEdit} patch={patch} />
      {!lidKeepsAwake(snapshot) && (
        <p className="text-xs text-muted-foreground">{t("settings:sleepInhibitionLidNote")}</p>
      )}
      {failed && (
        <p className="text-xs text-destructive">{t("settings:sleepInhibitionSaveFailed")}</p>
      )}
    </div>
  );
}
