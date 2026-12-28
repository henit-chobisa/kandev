package backendapp

import (
	"context"
	"strings"
	"testing"

	"github.com/kandev/kandev/internal/task/models"
	"github.com/kandev/kandev/internal/task/statussummary"
	"github.com/stretchr/testify/require"
)

type briefingBoard struct {
	tasks map[string]*models.Task
	plans map[string]string
}

func (b briefingBoard) GetTask(_ context.Context, id string) (*models.Task, error) {
	return b.tasks[id], nil
}

func (b briefingBoard) GetTaskPlan(_ context.Context, id string) (*models.TaskPlan, error) {
	if b.plans[id] == "" {
		return nil, nil
	}
	return &models.TaskPlan{TaskID: id, Content: b.plans[id]}, nil
}

func (b briefingBoard) ListChildrenLimited(_ context.Context, parentID string, _ int) ([]*models.Task, error) {
	var children []*models.Task
	for _, task := range b.tasks {
		if task.ParentID == parentID {
			children = append(children, task)
		}
	}
	return children, nil
}

func (b briefingBoard) GetTaskStatusSummaries(context.Context, []string) (map[string]*statussummary.TaskStatusSummary, error) {
	running := true
	return map[string]*statussummary.TaskStatusSummary{"card": {HasRunningSession: &running}}, nil
}

func TestCallBriefing(t *testing.T) {
	board := briefingBoard{
		tasks: map[string]*models.Task{
			"lead": {ID: "lead", Title: "Plane plan", State: "REVIEW"},
			"card": {ID: "card", ParentID: "lead", Title: "Core", State: "IN_PROGRESS"},
		},
		plans: map[string]string{"lead": "Two pull requests. " + strings.Repeat("é", briefingPlanRunes)},
	}
	for _, row := range []struct {
		name, task string
		want       []string
	}{
		{"a lead sees its plan and its subtask", "lead", []string{
			`This task: "Plane plan" (task_id lead, state REVIEW)`, "The start of its plan document", "Two pull requests.",
			"Its subtasks:\n- \"Core\" (task_id card, state IN_PROGRESS, its agent is working)",
		}},
		{"a subtask sees the plan of its lead", "card", []string{
			"It has no plan document.", `Its parent, the lead task: "Plane plan"`, "Two pull requests.",
		}},
	} {
		t.Run(row.name, func(t *testing.T) {
			text, err := callBriefing{tasks: board, summaries: board}.opening(context.Background(), row.task)
			require.NoError(t, err)
			for _, want := range row.want {
				require.Contains(t, text, want)
			}
		})
	}
}
