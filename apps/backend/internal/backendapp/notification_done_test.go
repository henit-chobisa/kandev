package backendapp

import (
	"context"
	"testing"
	"time"

	"github.com/kandev/kandev/internal/github"
	taskmodels "github.com/kandev/kandev/internal/task/models"
	wfmodels "github.com/kandev/kandev/internal/workflow/models"
)

type doneFakeTasks struct {
	tasks       map[string]*taskmodels.Task
	transitions map[string]taskmodels.StepTransition
}

func (f *doneFakeTasks) GetTask(_ context.Context, id string) (*taskmodels.Task, error) {
	return f.tasks[id], nil
}

func (f *doneFakeTasks) ListChildren(_ context.Context, parentID string) ([]*taskmodels.Task, error) {
	var out []*taskmodels.Task
	for _, task := range f.tasks {
		if task.ParentID == parentID {
			out = append(out, task)
		}
	}
	return out, nil
}

func (f *doneFakeTasks) ListTaskStepTransitions(_ context.Context, taskID string, _ int64, _ int) ([]taskmodels.StepTransition, error) {
	if tr, ok := f.transitions[taskID]; ok {
		return []taskmodels.StepTransition{tr}, nil
	}
	return nil, nil
}

type doneFakeSteps []*wfmodels.WorkflowStep

func (f doneFakeSteps) ListStepsByWorkflow(_ context.Context, _ string) ([]*wfmodels.WorkflowStep, error) {
	return f, nil
}

type doneFakePRs map[string][]*github.TaskPR

func (f doneFakePRs) ListTaskPRsByTaskIDs(_ context.Context, _ []string) (map[string][]*github.TaskPR, error) {
	return f, nil
}

type doneCall struct {
	taskID, occurrence string
	lead               bool
	prs                []string
}

type doneFakeSink struct{ calls []doneCall }

func (f *doneFakeSink) HandleTaskDone(_ context.Context, taskID, occurrenceID, _ string, lead bool, prs []string) {
	f.calls = append(f.calls, doneCall{taskID, occurrenceID, lead, prs})
}

func TestTaskDoneNotifier(t *testing.T) {
	now := time.Date(2026, 12, 10, 8, 0, 0, 0, time.UTC)
	steps := doneFakeSteps{
		{ID: "build", WorkflowID: "wf", Name: "Build", Position: 3},
		{ID: "review", WorkflowID: "wf", Name: "Review", Position: 4},
		{ID: "wfm", WorkflowID: "wf", Name: "Waiting for Merge", Position: 5},
		{ID: "done", WorkflowID: "wf", Name: "Done", Position: 6},
	}
	str := func(s string) *string { return &s }
	move := func(id int64, from, to string, age time.Duration) taskmodels.StepTransition {
		return taskmodels.StepTransition{ID: id, FromWorkflowID: str("wf"), FromWorkflowStepID: str(from),
			ToWorkflowID: str("wf"), ToWorkflowStepID: str(to), OccurredAt: now.Add(-age)}
	}
	card := func(id, parent, step string) *taskmodels.Task {
		return &taskmodels.Task{ID: id, ParentID: parent, WorkflowID: "wf", WorkflowStepID: step}
	}
	cases := []struct {
		name  string
		tasks []*taskmodels.Task
		tr    taskmodels.StepTransition
		want  []string
		later map[string]taskmodels.StepTransition // other children's transitions, handled after a
	}{
		{"enters waiting for merge", []*taskmodels.Task{card("a", "", "wfm")}, move(7, "review", "wfm", time.Minute), []string{"a:done:7"}, nil},
		{"moves inside a working step", []*taskmodels.Task{card("a", "", "review")}, move(7, "build", "review", time.Minute), nil, nil},
		{"finished to finished", []*taskmodels.Task{card("a", "", "done")}, move(7, "wfm", "done", time.Minute), nil, nil},
		{"old transition", []*taskmodels.Task{card("a", "", "wfm")}, move(7, "review", "wfm", time.Hour), nil, nil},
		{"last child finishes the lead", []*taskmodels.Task{card("lead", "", "build"), card("a", "lead", "wfm"), card("b", "lead", "done")},
			move(9, "review", "wfm", time.Minute), []string{"a:done:9", "lead:children-done:9"}, nil},
		{"a child still at work", []*taskmodels.Task{card("lead", "", "build"), card("a", "lead", "wfm"), card("b", "lead", "review")},
			move(9, "review", "wfm", time.Minute), []string{"a:done:9"}, nil},
		{"a second child's update repeats no feature done", []*taskmodels.Task{card("lead", "", "build"), card("a", "lead", "wfm"), card("b", "lead", "wfm")},
			move(9, "review", "wfm", time.Minute), []string{"a:done:9", "lead:children-done:9", "b:done:8"},
			map[string]taskmodels.StepTransition{"b": move(8, "review", "wfm", 2*time.Minute)}},
	}
	for _, tc := range cases {
		tasks := &doneFakeTasks{tasks: map[string]*taskmodels.Task{}, transitions: map[string]taskmodels.StepTransition{"a": tc.tr}}
		for _, task := range tc.tasks {
			tasks.tasks[task.ID] = task
		}
		sink := &doneFakeSink{}
		notifier := &taskDoneNotifier{tasks: tasks, steps: steps, sink: sink, now: func() time.Time { return now },
			prs: doneFakePRs{"a": {{PRNumber: 12, PRTitle: "Add stalled event"}}}}
		for id, tr := range tc.later {
			tasks.transitions[id] = tr
		}
		notifier.handle(context.Background(), "a", tc.tr.ID)
		notifier.handle(context.Background(), "a", tc.tr.ID)
		for id, tr := range tc.later {
			notifier.handle(context.Background(), id, tr.ID)
		}
		var got []string
		for _, call := range sink.calls {
			got = append(got, call.occurrence)
		}
		if len(got) != len(tc.want) {
			t.Fatalf("%s: occurrences = %v, want %v", tc.name, got, tc.want)
		}
		for i := range got {
			if got[i] != tc.want[i] {
				t.Errorf("%s: occurrence %d = %q, want %q", tc.name, i, got[i], tc.want[i])
			}
		}
		for _, call := range sink.calls {
			if call.lead && (len(call.prs) != 1 || call.prs[0] != "#12 Add stalled event") {
				t.Errorf("%s: lead PRs = %v, want the child's PR", tc.name, call.prs)
			}
		}
	}
}
