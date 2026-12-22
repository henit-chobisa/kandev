"use client";

import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { IconDots } from "@tabler/icons-react";
import { useResponsiveBreakpoint } from "@/hooks/use-responsive-breakpoint";
import { cn } from "@/lib/utils";

/**
 * A lead or autopilot chat has ONE composer box: the quick replies sit in its
 * tool row, and the status (chips, live line, the transcript's action icons)
 * in a tinted strip along its bottom. The box is built deep inside the
 * composer, the content up in the chat input area, so the box offers slots
 * and the area portals into them. Every other chat has no provider and keeps
 * its rows where they are.
 */
type SlotName = "tools" | "chips" | "live" | "actions";

type Slots = {
  elements: Partial<Record<SlotName, HTMLElement | null>>;
  setters: Record<SlotName, (element: HTMLElement | null) => void>;
};

const LeadComposerSlotsContext = createContext<Slots | null>(null);

export function LeadComposerSlotsProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children: ReactNode;
}) {
  const [tools, setTools] = useState<HTMLElement | null>(null);
  const [chips, setChips] = useState<HTMLElement | null>(null);
  const [live, setLive] = useState<HTMLElement | null>(null);
  const [actions, setActions] = useState<HTMLElement | null>(null);
  const value = useMemo<Slots>(
    () => ({
      elements: { tools, chips, live, actions },
      setters: { tools: setTools, chips: setChips, live: setLive, actions: setActions },
    }),
    [tools, chips, live, actions],
  );
  if (!enabled) return <>{children}</>;
  return (
    <LeadComposerSlotsContext.Provider value={value}>{children}</LeadComposerSlotsContext.Provider>
  );
}

/** True inside a lead or autopilot chat's composer. */
export function useHasLeadComposerSlots(): boolean {
  return useContext(LeadComposerSlotsContext) !== null;
}

/**
 * Renders `children` into the named slot of the box. Before the slot exists
 * (first paint) nothing shows; with no provider the children render in place.
 */
export function IntoLeadComposerSlot({ slot, children }: { slot: SlotName; children: ReactNode }) {
  const slots = useContext(LeadComposerSlotsContext);
  if (!slots) return <>{children}</>;
  const element = slots.elements[slot];
  return element ? createPortal(children, element) : null;
}

/** The quick replies' place in the tool row: a 1px divider, then the pills. */
export function LeadComposerToolsSlot() {
  const slots = useContext(LeadComposerSlotsContext);
  if (!slots) return null;
  return (
    <div className="flex flex-none items-center gap-1.5 pl-1 [&:has(>div:empty)]:hidden">
      <span aria-hidden="true" className="h-3.5 w-px flex-none bg-border" />
      <div ref={slots.setters.tools} className="flex flex-none items-center gap-1" />
    </div>
  );
}

/**
 * The quick replies' place on a desktop: above the box, on the next-step button's row, left-aligned,
 * so the tool row inside the box stays one calm line.
 */
export function LeadComposerAboveSlot() {
  const slots = useContext(LeadComposerSlotsContext);
  if (!slots) return null;
  return (
    <div
      ref={slots.setters.tools}
      data-testid="lead-chat-quick-replies-above"
      className="mr-auto flex min-w-0 flex-wrap items-center gap-1.5 [&:empty]:hidden"
    />
  );
}

/**
 * The quick replies' place on a phone: the mobile tool row has no room, so
 * they get their own row above it that scrolls sideways.
 */
export function LeadComposerMobileToolsRow() {
  const slots = useContext(LeadComposerSlotsContext);
  if (!slots) return null;
  return (
    <div
      data-testid="lead-chat-mobile-quick-replies"
      className="overflow-x-auto overscroll-x-contain scrollbar-hide border-t border-border px-2 py-1.5 [&:has(>div:empty)]:hidden"
    >
      <div ref={slots.setters.tools} className="flex w-max items-center gap-1.5" />
    </div>
  );
}

/**
 * A "…" button that folds secondary controls on a phone. The content stays
 * mounted (a slot may portal into it) and only shows while open; a tap on
 * any control inside closes it.
 */
export function LeadMobileMore({
  testId,
  contentRef,
  children,
}: {
  testId: string;
  contentRef?: (element: HTMLElement | null) => void;
  children?: ReactNode;
}) {
  const { t } = useTranslation("chat");
  const [open, setOpen] = useState(false);
  return (
    <div className="relative flex flex-none items-center">
      <button
        type="button"
        data-testid={testId}
        aria-label={t("chat:leadChatMore")}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground"
      >
        <IconDots className="h-4 w-4" aria-hidden="true" />
      </button>
      <div
        ref={contentRef}
        data-lead-mobile-more=""
        onClick={() => setOpen(false)}
        className={cn(
          "absolute bottom-full right-0 z-30 mb-1 flex items-center gap-1 rounded-md border border-border bg-popover p-1 shadow-md",
          !open && "hidden",
        )}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * The strip along the bottom of the box: chips and the live line on the left,
 * the transcript's action icons on the right. A running agent's thin progress
 * bar lies along its top edge (the live line draws it there).
 */
export function LeadComposerStrip() {
  const slots = useContext(LeadComposerSlotsContext);
  const { isMobile } = useResponsiveBreakpoint();
  if (!slots) return null;
  return (
    <div
      data-testid="lead-chat-composer-strip"
      className="relative flex min-h-[30px] items-center gap-2.5 border-t border-[#efede9] bg-[#faf9f7] px-[14px] py-[3px] text-[11.5px] text-muted-foreground dark:border-border dark:bg-muted/30"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2.5">
        <div
          ref={slots.setters.chips}
          data-lead-strip-chips
          // On a phone the chips scroll sideways instead of pushing the "…" out.
          className="flex flex-none items-center gap-2.5 empty:hidden max-sm:min-w-0 max-sm:shrink max-sm:overflow-x-auto max-sm:scrollbar-hide"
        />
        <div ref={slots.setters.live} className="min-w-0 flex-1" />
      </div>
      {isMobile ? (
        // A phone folds the transcript's action icons into one "…" so the
        // status line gets the width.
        <LeadMobileMore testId="lead-chat-strip-more" contentRef={slots.setters.actions} />
      ) : (
        <div
          ref={slots.setters.actions}
          data-lead-strip-actions
          className="flex flex-none items-center"
        />
      )}
    </div>
  );
}
