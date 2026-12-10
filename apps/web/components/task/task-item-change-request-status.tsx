import { RegisteredChangeRequestTaskIcon } from "@/components/integrations/registered-change-request-task-icon";
import { cn } from "@/lib/utils";
import { TaskContributionIcons } from "./task-contribution-icons";

export function TaskItemChangeRequestStatus({
  taskId,
  prInfo,
  className,
}: {
  taskId?: string;
  prInfo?: { number: number; state: string; aggregateState?: string };
  className?: string;
}) {
  if (!taskId && !prInfo) return null;
  return (
    <span
      data-testid="sidebar-task-change-request-status"
      className={cn("inline-flex shrink-0 items-center gap-1 empty:hidden", className)}
    >
      <TaskContributionIcons taskId={taskId} prInfo={prInfo} />
      {taskId ? <RegisteredChangeRequestTaskIcon taskId={taskId} /> : null}
    </span>
  );
}
