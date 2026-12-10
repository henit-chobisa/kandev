"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { IconCircleCheck } from "@tabler/icons-react";
import { DrawerDescription, DrawerHeader, DrawerTitle } from "@kandev/ui/drawer";
import { useAppStore } from "@/components/state-provider";
import { GridSpinner } from "@/components/grid-spinner";

/** How long "Already handled" stays up before the sheet closes on its own. */
const HANDLED_CLOSE_MS = 1500;

/** Big, thumb-sized buttons: the sheet is answered one-handed on a phone. */
export const SHEET_BUTTON_CLASS = "h-12 w-full justify-center text-sm";

/** The session's loaded messages and whether its history has arrived yet. */
export function useSessionMessages(sessionId: string | null) {
  const messages = useAppStore((state) =>
    sessionId ? state.messages.bySession[sessionId] : undefined,
  );
  const loaded = useAppStore((state) =>
    sessionId ? Boolean(state.messages.metaBySession[sessionId]?.historyInitialized) : true,
  );
  return { messages, loaded };
}

export function SheetHeading({ title, detail }: { title: ReactNode; detail?: ReactNode }) {
  return (
    <DrawerHeader className="px-0 pb-1 text-left">
      <DrawerTitle className="text-base">{title}</DrawerTitle>
      {detail ? <DrawerDescription className="text-sm">{detail}</DrawerDescription> : null}
    </DrawerHeader>
  );
}

export function SheetLoading() {
  const { t } = useTranslation();
  return (
    <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
      <GridSpinner className="text-foreground" />
      {t("task:pushAttentionLoading")}
    </div>
  );
}

/** The ask was answered elsewhere or expired: say so, then close. */
export function AlreadyHandled({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  useEffect(() => {
    const timer = window.setTimeout(onDone, HANDLED_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [onDone]);
  return (
    <div className="flex flex-col items-center gap-2 py-6" data-testid="attention-handled">
      <IconCircleCheck className="h-8 w-8 text-green-500" />
      <DrawerTitle className="text-base">{t("task:pushAttentionAlreadyHandled")}</DrawerTitle>
      <DrawerDescription className="text-sm">
        {t("task:pushAttentionAlreadyHandledDetail")}
      </DrawerDescription>
    </div>
  );
}

/**
 * Shared ask lifecycle: once this sheet has answered, the ask turning
 * resolved closes the sheet; resolved before any tap means "Already handled".
 */
export function useAnsweredClose(state: string, onDone: () => void) {
  const [acted, setActed] = useState(false);
  useEffect(() => {
    if (acted && state === "handled") onDone();
  }, [acted, state, onDone]);
  return { acted, markActed: useCallback(() => setActed(true), []) };
}
