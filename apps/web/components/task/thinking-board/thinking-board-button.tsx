"use client";

import { IconChalkboard } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";
import { Button } from "@kandev/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@kandev/ui/tooltip";
import { useOpenBoard } from "./open-board";

type Props = { taskId: string | null; sessionId: string | null; hidden?: boolean };

/** Opens the full-screen board. Nothing else opens it. */
export function ThinkingBoardButton({ taskId, sessionId, hidden }: Props) {
  const { t } = useTranslation();
  const open = useOpenBoard((state) => state.open);
  if (hidden || !taskId || !sessionId) return null;
  const label = t("task:thinkingBoardOpen");
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="icon"
          data-testid="thinking-board-button"
          aria-label={label}
          className="h-7 w-7 cursor-pointer"
          onClick={() => open({ taskId, sessionId })}
        >
          <IconChalkboard className="h-4 w-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
