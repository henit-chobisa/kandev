"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { IconCheck, IconCopy } from "@tabler/icons-react";
import { Switch } from "@kandev/ui/switch";
import { copyToClipboard } from "@/lib/utils/copy-to-clipboard";
import type { SleepInhibitionPatch, SleepInhibitionResponse } from "@/lib/types/system";

// i18n-exempt: a shell command shown verbatim for the owner to copy; its argv
// must match what the backend runs with sudo -n, character for character.
export const LID_SETUP_COMMAND =
  'echo "$USER ALL=(root) NOPASSWD: /usr/bin/pmset -a disablesleep 1, /usr/bin/pmset -a disablesleep 0" | sudo tee /etc/sudoers.d/kandev-lid-awake && sudo chmod 440 /etc/sudoers.d/kandev-lid-awake && sudo visudo -c';

/** Whether a closed lid keeps sleeping: shows the caveat note in its place. */
export function lidKeepsAwake(snapshot: SleepInhibitionResponse): boolean {
  return (
    snapshot.status.lid_setup === "ready" && (snapshot.settings.lid_awake ?? true) !== false
  );
}

function LidSetupCommand() {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1.5" data-testid="sleep-inhibition-lid-setup">
      <p className="text-xs text-muted-foreground">{t("settings:sleepInhibitionLidSetupHint")}</p>
      <div className="flex items-start gap-2 rounded-md border border-border/70 bg-muted/30 p-2">
        <code className="min-w-0 flex-1 break-all font-mono text-[0.7rem]">
          {LID_SETUP_COMMAND}
        </code>
        <button
          type="button"
          className="shrink-0 cursor-pointer text-muted-foreground hover:text-foreground"
          aria-label={t("settings:sleepInhibitionLidSetupCopy")}
          data-testid="sleep-inhibition-lid-setup-copy"
          onClick={() => {
            void copyToClipboard(LID_SETUP_COMMAND).then((success) => setCopied(success));
          }}
        >
          {copied ? <IconCheck className="size-3.5" /> : <IconCopy className="size-3.5" />}
        </button>
      </div>
    </div>
  );
}

/**
 * Keep a MacBook awake with the lid closed: while the host is held awake the
 * backend runs `sudo -n pmset -a disablesleep 1`, which needs a one-time
 * sudoers rule. Shown on macOS only; the setup command shows while the rule
 * is missing.
 */
export function SleepInhibitionLidControl({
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
  if (snapshot.status.platform !== "darwin") return null;
  const checked = snapshot.settings.lid_awake ?? true;
  const toggle = async (value: boolean) => {
    setBusy(true);
    setFailed(false);
    try {
      await patch({ lid_awake: value });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2" data-testid="sleep-inhibition-lid">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="sleep-inhibition-lid-switch" className="min-w-0 space-y-0.5">
          <p className="text-sm">{t("settings:sleepInhibitionLidLabel")}</p>
          <p className="text-xs text-muted-foreground">
            {t("settings:sleepInhibitionLidDescription")}
          </p>
        </label>
        <Switch
          id="sleep-inhibition-lid-switch"
          checked={checked}
          disabled={!canEdit || busy}
          data-testid="sleep-inhibition-lid-switch"
          onCheckedChange={(value) => void toggle(value)}
          className="shrink-0 cursor-pointer"
        />
      </div>
      {checked && snapshot.status.lid_setup === "missing" && <LidSetupCommand />}
      {failed && (
        <p className="text-xs text-destructive">{t("settings:sleepInhibitionSaveFailed")}</p>
      )}
    </div>
  );
}
