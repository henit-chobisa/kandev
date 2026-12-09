"use client";

import { useMemo } from "react";
import { Card, CardContent } from "@kandev/ui/card";
import { HOME_BOARD_CARD_CLASS, KanbanCardBody } from "@/components/kanban-card-content";
import {
  resolveTaskRepositoryChips,
  type RepositoryChip,
  type Task,
} from "@/components/kanban-card";
import { useAppStore } from "@/components/state-provider";
import { cn } from "@/lib/utils";
import type { Repository } from "@/lib/types/http";

type PreviewLook = { homeBoardLook?: boolean; isLastStep?: boolean };

function KanbanCardPreviewLayout({
  task,
  repositoryChips,
  homeBoardLook = false,
  isLastStep,
}: PreviewLook & {
  task: Task;
  repositoryChips: RepositoryChip[];
}) {
  return (
    <Card
      size="sm"
      data-testid="kanban-card-preview"
      className={cn(
        "w-full py-0 cursor-grabbing ring-0 pointer-events-none",
        homeBoardLook
          ? cn(
              HOME_BOARD_CARD_CLASS,
              "rotate-[1.5deg] shadow-[0_10px_24px_rgba(0,0,0,.14),0_2px_6px_rgba(0,0,0,.08)]",
            )
          : "shadow-lg border border-border",
      )}
    >
      <CardContent className={homeBoardLook ? "px-2.5 py-2" : "px-2 py-1"}>
        <KanbanCardBody
          task={task}
          repositoryChips={repositoryChips}
          homeBoardLook={homeBoardLook}
          isLastStep={isLastStep}
        />
      </CardContent>
    </Card>
  );
}

export function KanbanCardPreview({
  task,
  homeBoardLook,
  isLastStep,
}: PreviewLook & { task: Task }) {
  const repositoriesByWorkspace = useAppStore((state) => state.repositories.itemsByWorkspaceId);
  const repositoryChips = useMemo(
    () =>
      resolveTaskRepositoryChips(
        task,
        Object.values(repositoriesByWorkspace).flat() as Repository[],
      ),
    [repositoriesByWorkspace, task],
  );

  return (
    <KanbanCardPreviewLayout
      task={task}
      repositoryChips={repositoryChips}
      homeBoardLook={homeBoardLook}
      isLastStep={isLastStep}
    />
  );
}
