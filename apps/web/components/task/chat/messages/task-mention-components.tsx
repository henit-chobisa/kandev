"use client";

import { forwardRef, type ComponentPropsWithoutRef } from "react";
import { IconChecklist } from "@tabler/icons-react";
import TaskLink from "@/components/routing/task-link";
import { useLeadChat } from "@/components/task/chat/lead-chat/lead-chat-context";
import type { LeadCardState } from "@/components/task/chat/lead-chat/use-lead-chat";
import { useTaskById } from "@/hooks/domains/kanban/use-task-by-id";
import { dropTitlePrefix } from "@/lib/kanban/title-prefix";
import { useResponsiveBreakpoint } from "@/hooks/use-responsive-breakpoint";
import { useTaskColor } from "@/hooks/use-task-color";
import type { TaskColor } from "@/lib/task-colors";
import type { TaskMentionReference } from "@/lib/tasks/task-mention-references";
import { cn } from "@/lib/utils";

const TASK_REFERENCE_COLORS: Record<TaskColor, string> = {
  red: "border-red-500/30 bg-red-500/10 text-red-700! hover:bg-red-500/20 dark:text-red-300!",
  orange:
    "border-orange-500/30 bg-orange-500/10 text-orange-800! hover:bg-orange-500/20 dark:text-orange-300!",
  yellow:
    "border-yellow-500/30 bg-yellow-500/10 text-yellow-800! hover:bg-yellow-500/20 dark:text-yellow-300!",
  green:
    "border-green-500/30 bg-green-500/10 text-green-800! hover:bg-green-500/20 dark:text-green-300!",
  blue: "border-blue-500/30 bg-blue-500/10 text-blue-700! hover:bg-blue-500/20 dark:text-blue-300!",
  purple:
    "border-purple-500/30 bg-purple-500/10 text-purple-700! hover:bg-purple-500/20 dark:text-purple-300!",
  pink: "border-pink-500/30 bg-pink-500/10 text-pink-700! hover:bg-pink-500/20 dark:text-pink-300!",
};

type TaskMentionChipProps = Omit<
  ComponentPropsWithoutRef<typeof TaskLink>,
  "taskId" | "children"
> & {
  reference: TaskMentionReference;
  prefix?: string;
};

type MentionTone = "running" | "done" | "failed" | "idle";

const MENTION_DOT: Record<MentionTone, string> = {
  running: "bg-[#d97706]",
  done: "bg-[#16a34a]",
  failed: "bg-[#dc2626]",
  idle: "bg-[#a8a29e]",
};

/**
 * The card's state as a dot colour: running orange, done green, failed red,
 * waiting or blocked grey. The loaded board task wins (it updates live); the
 * lead's task graph answers for a card whose board is not loaded.
 */
function mentionTone(
  task: { state?: string; primarySessionState?: string | null } | null,
  card: LeadCardState | undefined,
): MentionTone {
  if (task) {
    const session = task.primarySessionState;
    if (task.state === "FAILED" || session === "FAILED") return "failed";
    if (task.state === "COMPLETED") return "done";
    if (session === "RUNNING" || session === "STARTING") return "running";
    return "idle";
  }
  if (!card) return "idle";
  if (card.state === "FAILED" || card.failed) return "failed";
  if (card.state === "COMPLETED") return "done";
  if (card.blocked) return "idle";
  return card.state === "IN_PROGRESS" ? "running" : "idle";
}

/**
 * A card named in a lead or autopilot chat, as an inline mention: a state dot
 * and the title, underlined, wrapping like text (no chip box). The full title
 * stays in the tooltip.
 */
const LeadTaskMention = forwardRef<
  HTMLAnchorElement,
  Omit<TaskMentionChipProps, "prefix"> & {
    titlePrefix: string;
    card: LeadCardState | undefined;
  }
>(function LeadTaskMention({ reference, titlePrefix, card, className, ...props }, ref) {
  const task = useTaskById(reference.taskId);
  return (
    <TaskLink
      {...props}
      ref={ref}
      taskId={reference.taskId}
      title={reference.title}
      data-testid="task-mention-chip"
      data-lead-mention
      className={cn("cursor-pointer", className)}
    >
      <span
        aria-hidden="true"
        data-lead-mention-dot
        className={MENTION_DOT[mentionTone(task, card)]}
      />
      {dropTitlePrefix(reference.title, titlePrefix)}
    </TaskLink>
  );
});

export const TaskMentionChip = forwardRef<HTMLAnchorElement, TaskMentionChipProps>(
  function TaskMentionChip({ reference, prefix = "@", className, ...props }, ref) {
    const lead = useLeadChat();
    if (lead)
      return (
        <LeadTaskMention
          {...props}
          ref={ref}
          reference={reference}
          titlePrefix={lead.cardTitlePrefix}
          card={lead.cardStates.get(reference.taskId)}
          className={className}
        />
      );
    return (
      <PlainTaskMentionChip
        {...props}
        ref={ref}
        reference={reference}
        prefix={prefix}
        className={className}
      />
    );
  },
);

const PlainTaskMentionChip = forwardRef<HTMLAnchorElement, TaskMentionChipProps>(
  function PlainTaskMentionChip({ reference, prefix = "@", className, ...props }, ref) {
    const { isMobile, isFinePointer } = useResponsiveBreakpoint();
    const color = useTaskColor(reference.taskId);
    return (
      <TaskLink
        {...props}
        ref={ref}
        taskId={reference.taskId}
        data-testid="task-mention-chip"
        className={cn(
          "inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5 align-middle text-[0.88em] font-medium no-underline! hover:no-underline! focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          color
            ? TASK_REFERENCE_COLORS[color]
            : "border-primary/30 bg-primary/10 text-primary! hover:bg-primary/20",
          prefix !== "" && (isMobile || !isFinePointer) ? "min-h-11" : "min-h-6",
          prefix === "" && "leading-snug",
          className,
        )}
      >
        <IconChecklist className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="min-w-0 whitespace-normal break-words [overflow-wrap:anywhere]">
          {prefix}
          {reference.title}
        </span>
      </TaskLink>
    );
  },
);
