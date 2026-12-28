package backendapp

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/kandev/kandev/internal/task/models"
	"github.com/kandev/kandev/internal/task/statussummary"
)

const (
	briefingPlanRunes   = 2500
	briefingParentRunes = 1500
	briefingSubtasks    = 12
)

// callRules is what the hidden Claude keeps in mind for the whole call.
const callRules = `You are on a voice call inside Kandev, about the Kandev task %s. You are the same agent that works on this task, with all of its Kandev tools.
- Anything about the task, its plan, documents, parent or subtasks: look it up in Kandev first, not in the code. get_task_plan_kandev reads a plan, list_related_tasks_kandev lists the parent, subtasks and their documents, get_task_conversation_kandev shows what an agent on another task said last. They all take a task_id, so you can read the parent and the subtasks too.
- "How is it going" means now. Look it up again; the chat above may be hours old.
- A plan can point to other files, such as human.md or a spec folder. Find their path in the chat above and read them.
- Read code only when they ask about code, or when no document answers.
- They are talking it over with you. Do not start work, change files, or create or message tasks unless they ask for that.
- They wait in silence while you work: make one or two lookups, then answer in a few spoken sentences.`

// callOpening asks for the first words of the call. Its answer also tells the
// voice in front of the agent what the agent can look up.
const callOpening = `Kandev sent this, not the person: the call has just connected. This is where the work stands now.

%s
Open the call without using any tool. In two short spoken sentences, say where the work stands, and that you have the plan and the related tasks here and can read any of them. Then stop and let them talk.`

type briefingTasks interface {
	GetTask(ctx context.Context, id string) (*models.Task, error)
	GetTaskPlan(ctx context.Context, taskID string) (*models.TaskPlan, error)
	ListChildrenLimited(ctx context.Context, parentID string, limit int) ([]*models.Task, error)
}

type briefingSummaries interface {
	GetTaskStatusSummaries(ctx context.Context, taskIDs []string) (map[string]*statussummary.TaskStatusSummary, error)
}

// callBriefing tells a call's Claude about its task as it is at that moment.
type callBriefing struct {
	tasks     briefingTasks
	summaries briefingSummaries
}

func (b callBriefing) opening(ctx context.Context, taskID string) (string, error) {
	task, err := b.tasks.GetTask(ctx, taskID)
	if err != nil {
		return "", fmt.Errorf("read the call's task: %w", err)
	}
	family := []*models.Task{task}
	if task.ParentID != "" {
		parent, err := b.tasks.GetTask(ctx, task.ParentID)
		if err != nil {
			return "", fmt.Errorf("read the call's parent task: %w", err)
		}
		family = append(family, parent)
	}
	children, err := b.tasks.ListChildrenLimited(ctx, taskID, briefingSubtasks)
	if err != nil {
		return "", fmt.Errorf("read the call's subtasks: %w", err)
	}
	ids := make([]string, 0, len(family)+len(children))
	for _, member := range append(append([]*models.Task{}, family...), children...) {
		ids = append(ids, member.ID)
	}
	summaries, err := b.summaries.GetTaskStatusSummaries(ctx, ids)
	if err != nil {
		return "", fmt.Errorf("read what the call's tasks are doing: %w", err)
	}

	var out strings.Builder
	out.WriteString("This task: " + taskLine(task, summaries[task.ID]))
	if err := b.writePlan(ctx, &out, task.ID, briefingPlanRunes); err != nil {
		return "", err
	}
	if len(family) > 1 {
		parent := family[1]
		out.WriteString("\nIts parent, the lead task: " + taskLine(parent, summaries[parent.ID]))
		if err := b.writePlan(ctx, &out, parent.ID, briefingParentRunes); err != nil {
			return "", err
		}
	}
	if len(children) > 0 {
		out.WriteString("\nIts subtasks:\n")
		for _, child := range children {
			out.WriteString("- " + taskLine(child, summaries[child.ID]))
		}
	}
	return fmt.Sprintf(callOpening, out.String()), nil
}

func (b callBriefing) writePlan(ctx context.Context, out *strings.Builder, taskID string, limit int) error {
	plan, err := b.tasks.GetTaskPlan(ctx, taskID)
	if err != nil {
		return fmt.Errorf("read a plan for the call: %w", err)
	}
	if plan == nil || strings.TrimSpace(plan.Content) == "" {
		out.WriteString("It has no plan document.\n")
		return nil
	}
	content := []rune(strings.TrimSpace(plan.Content))
	if len(content) <= limit {
		fmt.Fprintf(out, "Its plan document:\n<plan>\n%s\n</plan>\n", string(content))
		return nil
	}
	fmt.Fprintf(out, "The start of its plan document (get_task_plan_kandev has the rest):\n<plan>\n%s\n</plan>\n", string(content[:limit]))
	return nil
}

func taskLine(task *models.Task, summary *statussummary.TaskStatusSummary) string {
	doing := ""
	if summary != nil {
		if summary.HasRunningSession != nil && *summary.HasRunningSession {
			doing = ", its agent is working"
		}
		if summary.PendingAction != "" {
			doing += ", waiting on the person (" + summary.PendingAction + ")"
		}
		if summary.LastActivityAt != nil {
			doing += ", last activity " + summary.LastActivityAt.Local().Format(time.DateTime)
		}
	}
	return fmt.Sprintf("%q (task_id %s, state %s%s)\n", task.Title, task.ID, task.State, doing)
}
