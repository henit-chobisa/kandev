"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { useTranslation } from "react-i18next";
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import type { Message } from "@/lib/types/http";
import { attachmentContentUrl } from "@/lib/api/domains/attachment-api";
import { cn } from "@/lib/utils";
import type { LeadChatInfo } from "./use-lead-chat";

type HeaderAttachment = {
  attachment_id?: string;
  name?: string;
  size_bytes?: number;
};

/** The tabs under the header. A second tab is one more entry here. */
const LEAD_CHAT_TABS = [{ id: "activity", labelKey: "chat:leadChatTabActivity" }] as const;
type LeadChatTabId = (typeof LEAD_CHAT_TABS)[number]["id"];

function firstMessageAttachments(message: Message | null): HeaderAttachment[] {
  const metadata = message?.metadata as { attachments?: HeaderAttachment[] } | undefined;
  return Array.isArray(metadata?.attachments) ? metadata.attachments : [];
}

/** "127 KB", "2.4 MB": whole kilobytes, one decimal from a megabyte up. */
function chipSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

const comparable = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * The goal as the header shows it: the description without a first line that
 * only repeats the title ("Space Task Triggers" under "Space task triggers API").
 */
export function goalText(title: string, description: string): string {
  const text = description.trim();
  const newline = text.indexOf("\n");
  if (newline === -1) return text;
  const first = comparable(text.slice(0, newline));
  const heading = comparable(title);
  if (first && heading && heading.startsWith(first))
    return text.slice(newline + 1).trim();
  return text;
}

function Property({ label, value }: { label: string; value: ReactNode }) {
  return (
    <span className="text-xs text-muted-foreground">
      {label} <span className="text-foreground">{value}</span>
    </span>
  );
}

function HeaderProperties({ info, agentName }: { info: LeadChatInfo; agentName: string | null }) {
  const { t } = useTranslation("chat");
  const by = info.parentTaskId
    ? (info.parentTitle ?? t("chat:leadChatParentFallback"))
    : t("chat:leadChatByYou");
  return (
    <div data-testid="lead-chat-properties" className="flex flex-wrap gap-x-4 gap-y-1">
      <Property label={t("chat:leadChatBy")} value={by} />
      {info.stepName && <Property label={t("chat:leadChatStep")} value={info.stepName} />}
      {info.kind === "lead" && <Property label={t("chat:leadChatCards")} value={info.childCount} />}
      {info.kind === "autopilot" && (
        <Property label={t("chat:leadChatBlocks")} value={info.blocksCount} />
      )}
      {agentName && <Property label={t("chat:leadChatAgent")} value={agentName} />}
      {info.kind === "autopilot" && (
        <Property label={t("chat:leadChatMode")} value={t("chat:leadChatAutopilot")} />
      )}
    </div>
  );
}

function AttachmentChip({ attachment }: { attachment: HeaderAttachment }) {
  const { t } = useTranslation("chat");
  const name = attachment.name || t("chat:attachmentFallbackName");
  const size = typeof attachment.size_bytes === "number" ? chipSize(attachment.size_bytes) : null;
  const body = (
    <>
      {name}
      {size && <span className="ml-1 text-muted-foreground">{size}</span>}
    </>
  );
  const className =
    "rounded-md border border-border bg-white dark:bg-card px-[7px] py-[3px] text-[11.5px] text-foreground/80";
  if (!attachment.attachment_id) return <span className={className}>{body}</span>;
  return (
    <a
      href={attachmentContentUrl(attachment.attachment_id)}
      target="_blank"
      rel="noreferrer"
      className={cn(className, "hover:bg-muted/50")}
    >
      {body}
    </a>
  );
}

function InstructionsToggle({
  kind,
  instructions,
}: {
  kind: LeadChatInfo["kind"];
  instructions: string;
}) {
  const { t } = useTranslation("chat");
  const [open, setOpen] = useState(false);
  const label =
    kind === "lead" ? t("chat:leadChatLeadInstructions") : t("chat:leadChatCardInstructions");
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        data-testid="lead-chat-instructions-toggle"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex cursor-pointer items-center gap-1 px-1 py-[3px] text-[11.5px] text-muted-foreground hover:text-foreground"
      >
        {open ? (
          <IconChevronDown className="h-3 w-3" aria-hidden="true" />
        ) : (
          <IconChevronRight className="h-3 w-3" aria-hidden="true" />
        )}
        {label}
      </button>
      {open && (
        <pre
          data-testid="lead-chat-instructions"
          className="order-last w-full max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/30 p-3 font-mono text-xs text-muted-foreground"
        >
          {instructions}
        </pre>
      )}
    </>
  );
}

function LeadChatTabs() {
  const { t } = useTranslation("chat");
  const active: LeadChatTabId = "activity";
  return (
    <div
      role="tablist"
      aria-label={t("chat:leadChatTabsLabel")}
      className="mb-[18px] flex gap-[18px] border-b border-border text-[12.5px]"
    >
      {LEAD_CHAT_TABS.map((tab) => (
        <span
          key={tab.id}
          role="tab"
          aria-selected={tab.id === active}
          className={cn(
            "-mb-px pb-2",
            tab.id === active
              ? "border-b-2 border-foreground font-medium text-foreground"
              : "text-muted-foreground",
          )}
        >
          {t(tab.labelKey)}
        </span>
      ))}
    </div>
  );
}

/** The goal, clamped to four lines; "Show more" opens it in place. */
function GoalText({ text }: { text: string }) {
  const { t } = useTranslation("chat");
  const ref = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || open) return;
    const measure = () => setOverflows(node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [text, open]);
  return (
    <div className="flex flex-col items-start gap-1">
      <p
        ref={ref}
        data-testid="lead-chat-goal"
        className={cn(
          "m-0 whitespace-pre-wrap break-words text-[13.5px] leading-[1.65] text-foreground",
          !open && "line-clamp-4",
        )}
      >
        {open ? text : text.replace(/\n\s*\n+/g, "\n")}
      </p>
      {(overflows || open) && (
        <button
          type="button"
          aria-expanded={open}
          data-testid="lead-chat-goal-toggle"
          onClick={() => setOpen((value) => !value)}
          className="cursor-pointer border-0 bg-transparent p-0 text-[12px] text-muted-foreground hover:text-foreground"
        >
          {open ? t("chat:leadChatShowLess") : t("chat:leadChatShowMore")}
        </button>
      )}
    </div>
  );
}

export type LeadHeaderProps = {
  info: LeadChatInfo;
  agentName: string | null;
  /** The session's first prompt (the step's full instructions), when loaded. */
  firstMessage: Message | null;
};

/**
 * Title, properties, goal, chips and the folded instructions. Self-contained,
 * so it can be mounted anywhere (the chat's first row today).
 */
export function LeadHeaderBody({ info, agentName, firstMessage }: LeadHeaderProps) {
  const { t } = useTranslation("chat");
  const attachments = firstMessageAttachments(firstMessage);
  const instructions = firstMessage?.content?.trim() ? firstMessage.content : null;
  const goal = goalText(info.title, info.description);
  return (
    <div className="flex flex-col gap-2.5">
      <h1 className="m-0 text-[20px] font-medium leading-tight tracking-[-0.01em] text-foreground">
        {info.title}
      </h1>
      <HeaderProperties info={info} agentName={agentName} />
      <div className="mt-1 text-[11px] font-medium uppercase tracking-[0.04em] text-muted-foreground">
        {t("chat:leadChatGoal")}
      </div>
      <GoalText text={goal || t("chat:leadChatNoGoal")} />
      {(attachments.length > 0 || instructions) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {attachments.map((attachment, index) => (
            <AttachmentChip key={attachment.attachment_id ?? index} attachment={attachment} />
          ))}
          {instructions && <InstructionsToggle kind={info.kind} instructions={instructions} />}
        </div>
      )}
    </div>
  );
}

/** The nearest scrolling ancestor (the transcript's scroll box). */
function scrollParentOf(node: HTMLElement | null): HTMLElement | null {
  let current = node?.parentElement ?? null;
  while (current) {
    const overflow = getComputedStyle(current).overflowY;
    if (overflow === "auto" || overflow === "scroll") return current;
    current = current.parentElement;
  }
  return null;
}

/** Whether the element is inside its scroll box's view; true until first observed. */
function useOnScreen(ref: RefObject<HTMLElement | null>): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      root: scrollParentOf(node),
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
  return visible;
}

/** Closes on Esc or a press outside the panel and its toggle. */
function useDismiss(
  open: boolean,
  close: () => void,
  inside: RefObject<HTMLElement | null>[],
): void {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (inside.some((ref) => ref.current?.contains(target))) return;
      close();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open, close, inside]);
}

/**
 * The slim bar a long transcript shows once the header has scrolled out:
 * title (back to the top), step, cards or blocks, and a chevron that drops
 * the whole header over the chat. Sticky inside the chat column, so nothing
 * is pinned while the real header is on screen.
 */
function CollapsedHeaderBar({
  props,
  anchorRef,
}: {
  props: LeadHeaderProps;
  anchorRef: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation("chat");
  const { info } = props;
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const insideRefs = useMemo(() => [panelRef, buttonRef], []);
  useDismiss(open, close, insideRefs);
  const toTop = () => {
    setOpen(false);
    scrollParentOf(anchorRef.current)?.scrollTo({ top: 0, behavior: "smooth" });
  };
  return (
    <div className="sticky top-0 z-20 -mx-7 h-0">
      <div
        data-testid="lead-chat-header-bar"
        className="absolute inset-x-0 top-0 box-border flex h-9 items-center gap-4 border-b border-border bg-background px-7 text-xs text-muted-foreground"
      >
        <button
          type="button"
          onClick={toTop}
          title={t("chat:leadChatBackToTop")}
          className="min-w-0 cursor-pointer truncate border-0 bg-transparent p-0 text-left text-[13px] font-medium text-foreground"
        >
          {info.title}
        </button>
        {info.stepName && (
          <span className="flex-none whitespace-nowrap">
            {t("chat:leadChatStep")} <span className="text-foreground">{info.stepName}</span>
          </span>
        )}
        <span className="flex-none whitespace-nowrap">
          {info.kind === "lead" ? t("chat:leadChatCards") : t("chat:leadChatBlocks")}{" "}
          <span className="text-foreground">
            {info.kind === "lead" ? info.childCount : info.blocksCount}
          </span>
        </span>
        <div className="flex-1" />
        <button
          ref={buttonRef}
          type="button"
          aria-expanded={open}
          aria-label={t("chat:leadChatGoalButton")}
          data-testid="lead-chat-header-toggle"
          onClick={() => setOpen((value) => !value)}
          className={cn(
            "flex h-[26px] w-[26px] flex-none cursor-pointer items-center justify-center rounded-md border border-border/70 bg-transparent p-0 text-muted-foreground hover:text-foreground",
            open && "bg-muted text-foreground",
          )}
        >
          <IconChevronDown
            className={cn("h-3.5 w-3.5 transition-transform", open && "rotate-180")}
            aria-hidden="true"
          />
        </button>
      </div>
      {open && (
        <div className="absolute inset-x-7 top-11">
          <div
            ref={panelRef}
            role="dialog"
            aria-label={info.title}
            data-testid="lead-chat-header-panel"
            className="max-h-[60vh] overflow-y-auto rounded-lg border border-border bg-white dark:bg-card px-5 pb-5 pt-[18px] shadow-[0_8px_24px_rgba(40,35,25,0.12)]"
          >
            <LeadHeaderBody {...props} />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The issue header at the top of a lead or autopilot task's chat. It scrolls
 * away with the messages (title, properties, the goal, the first message's
 * attachments and the folded step prompt); once it has, a slim bar stands in.
 * Its rows are siblings in the chat column, so the bar sticks for the whole
 * transcript.
 */
export function LeadIssueHeader(props: LeadHeaderProps) {
  const headerRef = useRef<HTMLDivElement>(null);
  const headerOnScreen = useOnScreen(headerRef);
  return (
    <>
      {!headerOnScreen && <CollapsedHeaderBar props={props} anchorRef={headerRef} />}
      <div ref={headerRef} data-testid="lead-chat-header" className="pb-5">
        <LeadHeaderBody {...props} />
      </div>
      <LeadChatTabs />
    </>
  );
}
