"use client";

import type { HTMLAttributes, ReactNode } from "react";
import { Checkbox } from "@kandev/ui/checkbox";
import { IconChevronRight, IconGripVertical } from "@tabler/icons-react";
import { cn } from "@kandev/ui/lib/utils";
import { useTranslation } from "react-i18next";
import type { WorkflowAttention } from "@/lib/kanban/card-meta";

export type SwimlaneHeaderProps = {
  workflowName: string;
  taskCount: number;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  dragHandleProps?: HTMLAttributes<HTMLDivElement>;
  onToggleMultiSelect?: () => void;
  isMultiSelectMode?: boolean;
  /** Per-lane column visibility control; the header stays a pure props component. */
  columnsMenu?: ReactNode;
  /** Tasks in this workflow that need the user, else tasks with a working agent. */
  attention?: WorkflowAttention | null;
};

function AttentionText({ attention }: { attention: WorkflowAttention }) {
  const { t } = useTranslation();
  const needs = attention.tone === "needs";
  return (
    <span
      data-testid="swimlane-attention"
      className={cn(
        "shrink-0 whitespace-nowrap text-[11px]",
        needs ? "text-[#8a4300] dark:text-amber-400" : "text-[#1f4fa8] dark:text-blue-400",
      )}
    >
      {needs
        ? t("kanban:homeBoard.needYou", { count: attention.count })
        : t("kanban:homeBoard.agentWorking", { count: attention.count })}
    </span>
  );
}

function MultiSelectToggle({ onToggle, active }: { onToggle: () => void; active: boolean }) {
  const { t } = useTranslation();
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onToggle}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onToggle()}
      data-testid="multi-select-toggle"
      className="ml-[5px] flex shrink-0 cursor-pointer items-center gap-[6px] text-[11px] leading-[15px] text-[#44443f] transition-colors hover:text-foreground dark:text-muted-foreground"
    >
      <Checkbox
        checked={active}
        className="pointer-events-none h-3.5 w-3.5"
        tabIndex={-1}
        aria-hidden
      />
      {t("kanban:multiSelect")}
    </div>
  );
}

export function SwimlaneHeader({
  workflowName,
  taskCount,
  isCollapsed,
  onToggleCollapse,
  dragHandleProps,
  onToggleMultiSelect,
  isMultiSelectMode,
  columnsMenu,
  attention,
}: SwimlaneHeaderProps) {
  return (
    <div
      className="mx-[10px] mt-[11px] mb-[8px] flex items-center gap-[8px] rounded-[6px] bg-[#ededea] px-[8px] py-[2px] dark:bg-muted"
      data-testid="swimlane-header"
      data-multi-select-active={isMultiSelectMode ? "true" : undefined}
    >
      {dragHandleProps && (
        <div
          className="cursor-grab active:cursor-grabbing shrink-0"
          data-testid="swimlane-drag-handle"
          {...dragHandleProps}
        >
          <IconGripVertical className="h-3.5 w-3.5 text-muted-foreground" />
        </div>
      )}
      <button
        type="button"
        onClick={onToggleCollapse}
        aria-expanded={!isCollapsed}
        className="flex min-h-[26px] min-w-0 shrink cursor-pointer items-center gap-[8px]"
      >
        <IconChevronRight
          className={cn(
            "h-[10px] w-[10px] shrink-0 text-[#55554f] transition-transform dark:text-muted-foreground",
            !isCollapsed && "rotate-90",
          )}
        />
        <span className="truncate text-xs font-semibold text-[#1d1d1b] dark:text-foreground">
          {workflowName}
        </span>
        <span className="shrink-0 rounded-[8px] bg-white px-[6px] text-[10px] leading-[1.3] text-[#44443f] dark:bg-background dark:text-muted-foreground">
          {taskCount}
        </span>
      </button>
      {onToggleMultiSelect && (
        <MultiSelectToggle onToggle={onToggleMultiSelect} active={!!isMultiSelectMode} />
      )}
      <div className="flex-1" />
      {attention && <AttentionText attention={attention} />}
      {columnsMenu && (
        <div className="shrink-0 opacity-60 hover:opacity-100 has-[:focus-visible]:opacity-100">
          {columnsMenu}
        </div>
      )}
    </div>
  );
}
