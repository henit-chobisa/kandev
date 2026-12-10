"use client";

import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import type { Message } from "@/lib/types/http";
import { attachmentContentUrl } from "@/lib/api/domains/attachment-api";
import { formatBytes } from "@/lib/utils/format-bytes";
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
  const size =
    typeof attachment.size_bytes === "number" ? formatBytes(attachment.size_bytes) : null;
  const body = (
    <>
      {name}
      {size && <span className="ml-1 text-muted-foreground">{size}</span>}
    </>
  );
  const className =
    "rounded-md border border-border bg-card px-[7px] py-[3px] text-[11.5px] text-foreground/80";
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

/**
 * The issue header at the top of a lead or autopilot task's chat. It scrolls
 * away with the messages: title, properties, the goal, the first message's
 * attachments, and the folded step prompt that used to open the chat.
 */
export function LeadIssueHeader({
  info,
  agentName,
  firstMessage,
}: {
  info: LeadChatInfo;
  agentName: string | null;
  /** The session's first prompt (the step's full instructions), when loaded. */
  firstMessage: Message | null;
}) {
  const { t } = useTranslation("chat");
  const attachments = firstMessageAttachments(firstMessage);
  const instructions = firstMessage?.content?.trim() ? firstMessage.content : null;
  return (
    <div data-testid="lead-chat-header">
      <div className="flex flex-col gap-2.5 pb-5">
        <h1 className="m-0 text-xl font-medium tracking-[-0.01em] text-foreground">{info.title}</h1>
        <HeaderProperties info={info} agentName={agentName} />
        <div className="mt-1 text-[11px] font-medium uppercase tracking-[0.04em] text-muted-foreground">
          {t("chat:leadChatGoal")}
        </div>
        <p className="m-0 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground">
          {info.description.trim() || t("chat:leadChatNoGoal")}
        </p>
        {(attachments.length > 0 || instructions) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {attachments.map((attachment, index) => (
              <AttachmentChip key={attachment.attachment_id ?? index} attachment={attachment} />
            ))}
            {instructions && <InstructionsToggle kind={info.kind} instructions={instructions} />}
          </div>
        )}
      </div>
      <LeadChatTabs />
    </div>
  );
}
