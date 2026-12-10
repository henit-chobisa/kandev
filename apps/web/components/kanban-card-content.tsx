"use client";

import { type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { CSS, type Transform } from "@dnd-kit/utilities";
import type { DraggableAttributes, DraggableSyntheticListeners } from "@dnd-kit/core";
import { Card, CardContent } from "@kandev/ui/card";
import { Checkbox } from "@kandev/ui/checkbox";
import { PRTaskIcon } from "@/components/github/pr-task-icon";
import { MRTaskIcon } from "@/components/gitlab/mr-task-icon";
import { RegisteredChangeRequestTaskIcon } from "@/components/integrations/registered-change-request-task-icon";
import { KanbanCardActions } from "@/components/kanban-card-actions";
import { type KanbanCardMenuEntry } from "@/components/kanban-card-menu-items";
import { TaskCardIndicators, TaskCardTags } from "@/components/kanban-card-plugin-slots";
import {
  KanbanCardBadges,
  KanbanCardRelationship,
  RepoChipRow,
} from "@/components/kanban-card-status-strip";
import { KanbanCardPriorityIndicator } from "@/components/kanban-card-priority-indicator";
import {
  KanbanCardNextRow,
  KanbanCardRefRow,
  KanbanCardStatusRow,
  useKanbanCardPR,
} from "@/components/kanban-card-meta";
import { useHomeBoardLook } from "@/components/kanban/home-board-context";
import { CardTitle } from "@/components/kanban-card-title";
import { RemoteCloudTooltip } from "@/components/task/remote-cloud-tooltip";
import { useLeadWaitingOnCards } from "@/hooks/domains/kanban/use-lead-waiting-on-cards";
import { cardState } from "@/lib/kanban/card-meta";
import { taskPRInfoFromSummary } from "@/lib/task-pr-info";
import { cn } from "@/lib/utils";
import { needsAction } from "@/lib/utils/needs-action";
import type { KanbanPresentation, RepositoryChip, Task } from "@/components/kanban-card";

export {
  renderSubagentCountChip,
  renderTaskStatusIcon,
} from "@/components/kanban-card-status-icon";

export type KanbanCardActionProps = {
  task: Task;
  showMaximizeButton?: boolean;
  onOpenFullPage?: (task: Task) => void;
  menuEntries: KanbanCardMenuEntry[];
  isDeleting?: boolean;
  isArchiving?: boolean;
  menuTriggerRef?: RefObject<HTMLButtonElement | null>;
  onPRMenuOpenChange?: (open: boolean) => void;
};

type DraggableCardState = {
  attributes: DraggableAttributes;
  listeners: DraggableSyntheticListeners;
  setNodeRef: (element: HTMLElement | null) => void;
  transform: Transform | null;
  isDragging: boolean;
};

export type KanbanCardShellProps = KanbanCardActionProps &
  DraggableCardState & {
    presentation?: KanbanPresentation;
    repositoryChips?: RepositoryChip[];
    isSelected?: boolean;
    isMultiSelectMode?: boolean;
    isPreviewed: boolean;
    onClick: (e: React.MouseEvent) => void;
    onCheckboxClick: (e: React.MouseEvent) => void;
    /** Keyboard reorder (REQ-TASKS-KANBAN-TASK-REORDERING-001.12). */
    onKeyDown?: (event: React.KeyboardEvent) => void;
    isPickedUpForReorder?: boolean;
    /** The card sits on its workflow's last step. */
    isLastStep?: boolean;
  };

type KanbanCardBodyProps = {
  task: Task;
  repositoryChips: RepositoryChip[];
  actions?: React.ReactNode;
  enableTitleHover?: boolean;
  /** Overrides the Home board look from context; the drag overlay renders outside it. */
  homeBoardLook?: boolean;
  isLastStep?: boolean;
};

function KanbanCardRemoteIcon({ task }: { task: Task }) {
  if (!task.isRemoteExecutor) return null;
  return (
    <RemoteCloudTooltip
      taskId={task.id}
      sessionId={task.primarySessionId ?? null}
      executorId={task.primaryExecutorId}
      executorType={task.primaryExecutorType}
      fallbackName={task.primaryExecutorName ?? task.primaryExecutorType}
    />
  );
}

/** Home board card: ref row, title, then the next-step and status rows. */
function HomeBoardCardBody({
  task,
  actions,
  enableTitleHover,
  isLastStep = false,
}: Omit<KanbanCardBodyProps, "homeBoardLook" | "repositoryChips">) {
  const pr = useKanbanCardPR(task.id);
  const waitingOnCards = useLeadWaitingOnCards(task);
  const state = cardState(task, isLastStep, waitingOnCards);
  return (
    <div className="flex flex-col gap-[6px]" data-testid="kanban-card-home-body">
      <KanbanCardRefRow task={task} pr={pr} />
      <div className="flex items-start justify-between gap-[8px]">
        <div className="flex min-w-0 flex-1 items-center gap-[4px]" data-testid="kanban-card-title-row">
          <CardTitle
            task={task}
            enableTitleHover={enableTitleHover}
            className="text-xs leading-[1.35] text-[#1d1d1b] dark:text-foreground"
          />
          {/* No PR glyph here: the ref row above already reads "repo #123" and the status row carries its checks. */}
          <MRTaskIcon taskId={task.id} />
          <RegisteredChangeRequestTaskIcon taskId={task.id} />
          <TaskCardIndicators task={task} />
        </div>
        <KanbanCardRemoteIcon task={task} />
        {actions}
      </div>
      <KanbanCardRelationship task={task} />
      <KanbanCardBadges task={task} hideSessionCount className="mt-0" />
      <TaskCardTags task={task} />
      <KanbanCardNextRow task={task} state={state} waitingOnCards={waitingOnCards} />
      <KanbanCardStatusRow task={task} state={state} pr={pr} waitingOnCards={waitingOnCards} />
    </div>
  );
}

export function KanbanCardBody({ homeBoardLook, ...props }: KanbanCardBodyProps) {
  const contextLook = useHomeBoardLook();
  if (homeBoardLook ?? contextLook) return <HomeBoardCardBody {...props} />;
  return <StockKanbanCardBody {...props} />;
}

function StockKanbanCardBody({
  task,
  repositoryChips,
  actions,
  enableTitleHover,
}: Omit<KanbanCardBodyProps, "homeBoardLook" | "isLastStep">) {
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <RepoChipRow chips={repositoryChips} />
          <div className="flex items-center gap-1 min-w-0" data-testid="kanban-card-title-row">
            <CardTitle task={task} enableTitleHover={enableTitleHover} />
            <KanbanCardPriorityIndicator priority={task.priority} />
            <PRTaskIcon taskId={task.id} prInfo={taskPRInfoFromSummary(task.statusSummary)} />
            <MRTaskIcon taskId={task.id} />
            <RegisteredChangeRequestTaskIcon taskId={task.id} />
            <TaskCardIndicators task={task} />
          </div>
        </div>
        <KanbanCardRemoteIcon task={task} />
        {actions}
      </div>
      {task.description && (
        <p className="text-xs text-muted-foreground mt-1 leading-tight line-clamp-1">
          {task.description}
        </p>
      )}
      <KanbanCardRelationship task={task} />
      <KanbanCardBadges task={task} />
      <TaskCardTags task={task} />
    </>
  );
}

function KanbanCardCheckbox({
  taskId,
  taskTitle,
  isSelected,
  onCheckboxClick,
}: {
  taskId: string;
  taskTitle: string;
  isSelected?: boolean;
  onCheckboxClick: (e: React.MouseEvent) => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="mt-0.5 shrink-0"
      onClick={onCheckboxClick}
      onPointerDown={(e) => e.stopPropagation()}
      data-testid={`task-select-checkbox-${taskId}`}
    >
      <Checkbox
        checked={!!isSelected}
        aria-label={t("kanban:selectTask", { title: taskTitle })}
        className="cursor-pointer border-muted-foreground/50"
      />
    </div>
  );
}

type CardShellState = {
  isSelected?: boolean;
  isDragging?: boolean;
  isPreviewed?: boolean;
  isPickedUpForReorder?: boolean;
  homeBoardLook?: boolean;
  isLastStep?: boolean;
};

/** Home board card surface; the dragged source stays as a dashed placeholder. */
export const HOME_BOARD_CARD_CLASS =
  "rounded-md border border-[#e4e4df] bg-white dark:border-border dark:bg-card";

function homeBoardShellClassName({ isDragging, isLastStep }: CardShellState): string {
  return cn(
    "group bg-card data-[size=sm]:py-0 cursor-pointer mb-1.5 w-full py-0 relative overflow-visible shadow-none ring-0 touch-auto",
    HOME_BOARD_CARD_CLASS,
    isLastStep && "opacity-[.72]",
    isDragging &&
      "border-[1.5px] border-dashed border-[#c8c5bf] bg-transparent opacity-100 dark:border-border dark:bg-transparent [&>*]:invisible",
  );
}

function getKanbanCardShellClassName(task: Task, state: CardShellState): string {
  const { isSelected, isDragging, isPreviewed, isPickedUpForReorder } = state;
  return cn(
    state.homeBoardLook
      ? homeBoardShellClassName(state)
      : "group max-h-48 bg-card rounded-sm data-[size=sm]:py-1 cursor-pointer mb-2 w-full py-0 relative border border-border overflow-visible shadow-none ring-0 touch-auto",
    !state.homeBoardLook && needsAction(task) && !isSelected && "border-l-2 border-l-amber-500",
    !state.homeBoardLook && isDragging && "opacity-50 z-50",
    isSelected && "ring-1 ring-primary/60 border-primary/60",
    isPreviewed && !isSelected && "ring-2 ring-primary border-primary",
    isPickedUpForReorder && "ring-2 ring-primary border-primary",
  );
}

/** Phone cards activate normally; drag pickup belongs to wider presentations. */
function getDragInteractionProps(
  isMobile: boolean,
  isMultiSelectMode: boolean | undefined,
  listeners: DraggableSyntheticListeners,
  attributes: DraggableAttributes,
  onKeyDown: ((event: React.KeyboardEvent) => void) | undefined,
) {
  if (isMultiSelectMode) return {};
  if (isMobile) {
    return {
      role: "button",
      tabIndex: 0,
      onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
        if (event.target !== event.currentTarget || event.repeat) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.currentTarget.click();
        }
      },
    };
  }
  return { ...listeners, ...attributes, onKeyDown };
}

function KanbanCardActionSlot({
  isMultiSelectMode,
  task,
  showMaximizeButton,
  onOpenFullPage,
  menuEntries,
  isDeleting,
  isArchiving,
  menuTriggerRef,
  onPRMenuOpenChange,
}: KanbanCardActionProps & { isMultiSelectMode?: boolean }) {
  if (isMultiSelectMode) return null;
  return (
    <KanbanCardActions
      task={task}
      showMaximizeButton={showMaximizeButton}
      onOpenFullPage={onOpenFullPage}
      menuEntries={menuEntries}
      isDeleting={isDeleting}
      isArchiving={isArchiving}
      menuTriggerRef={menuTriggerRef}
      onPRMenuOpenChange={onPRMenuOpenChange}
    />
  );
}

export function KanbanCardShell({
  task,
  presentation = "desktop",
  repositoryChips,
  attributes,
  listeners,
  setNodeRef,
  transform,
  isDragging,
  isPreviewed,
  isSelected,
  isMultiSelectMode,
  showMaximizeButton,
  isDeleting,
  isArchiving,
  onClick,
  onCheckboxClick,
  onOpenFullPage,
  onKeyDown,
  isPickedUpForReorder,
  menuEntries,
  menuTriggerRef,
  onPRMenuOpenChange,
  isLastStep,
}: KanbanCardShellProps) {
  const homeBoardLook = useHomeBoardLook();
  const showCheckbox = isMultiSelectMode || !!isSelected;
  const style = {
    transform: homeBoardLook ? undefined : CSS.Translate.toString(transform),
    transition: "none",
    willChange: isDragging ? "transform" : undefined,
  };

  return (
    <Card
      size="sm"
      ref={setNodeRef}
      style={style}
      data-testid={`task-card-${task.id}`}
      data-kanban-card=""
      className={getKanbanCardShellClassName(task, {
        isSelected,
        isDragging,
        isPreviewed,
        isPickedUpForReorder,
        homeBoardLook,
        isLastStep,
      })}
      aria-grabbed={(presentation !== "mobile" && isPickedUpForReorder) || undefined}
      onClick={onClick}
      {...getDragInteractionProps(
        presentation === "mobile",
        isMultiSelectMode,
        listeners,
        attributes,
        onKeyDown,
      )}
    >
      <CardContent
        className={homeBoardLook ? "group-data-[size=sm]/card:px-2.5 py-2" : "px-2 py-1"}
      >
        <div className="flex items-start gap-1.5">
          {showCheckbox && (
            <KanbanCardCheckbox
              taskId={task.id}
              taskTitle={task.title}
              isSelected={isSelected}
              onCheckboxClick={onCheckboxClick}
            />
          )}
          <div className="min-w-0 flex-1">
            <KanbanCardBody
              task={task}
              repositoryChips={repositoryChips ?? []}
              enableTitleHover={!isMultiSelectMode}
              homeBoardLook={homeBoardLook}
              isLastStep={isLastStep}
              actions={
                <KanbanCardActionSlot
                  isMultiSelectMode={isMultiSelectMode}
                  task={task}
                  showMaximizeButton={showMaximizeButton}
                  onOpenFullPage={onOpenFullPage}
                  menuEntries={menuEntries}
                  isDeleting={isDeleting}
                  isArchiving={isArchiving}
                  menuTriggerRef={menuTriggerRef}
                  onPRMenuOpenChange={onPRMenuOpenChange}
                />
              }
            />
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
