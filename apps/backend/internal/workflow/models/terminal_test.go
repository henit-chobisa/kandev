package models

import "testing"

func TestIsTerminalStepName(t *testing.T) {
	tests := []struct {
		name string
		want bool
	}{
		{name: "done", want: true},
		{name: "Done", want: true},
		{name: "DONE", want: true},
		{name: " Done ", want: true},
		{name: "complete", want: true},
		{name: "Complete", want: true},
		{name: "COMPLETE", want: true},
		{name: " Complete ", want: true},
		{name: "completed", want: true},
		{name: "Completed", want: true},
		{name: "COMPLETED", want: true},
		{name: " Completed ", want: true},
		{name: "approved", want: true},
		{name: "Approved", want: true},
		{name: "APPROVED", want: true},
		{name: " Approved ", want: true},
		{name: "Work", want: false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := IsTerminalStepName(tt.name); got != tt.want {
				t.Fatalf("IsTerminalStepName(%q) = %v, want %v", tt.name, got, tt.want)
			}
		})
	}
}

func TestFinalAndCompletingPredicates(t *testing.T) {
	fixtures := completionPredicateFixtures()
	for i := range fixtures {
		step := &fixtures[i]
		next := nextStepWithHigherPosition(fixtures, step)
		t.Run(step.ID, func(t *testing.T) {
			wantFinal := next == nil
			if got := IsFinalStep(step, next); got != wantFinal {
				t.Errorf("IsFinalStep() = %v, want %v", got, wantFinal)
			}
			wantCompleting := wantFinal && step.CompleteTaskOnEnter
			if got := CompletesTaskOnEnter(step, next); got != wantCompleting {
				t.Errorf("CompletesTaskOnEnter() = %v, want %v", got, wantCompleting)
			}
		})
	}

	if IsFinalStep(nil, nil) || CompletesTaskOnEnter(nil, nil) {
		t.Fatal("nil step must not be final or completing")
	}
}

func completionPredicateFixtures() []WorkflowStep {
	return []WorkflowStep{
		{ID: "backlog", WorkflowID: "workflow", Position: 0},
		{ID: "checked-nonfinal", WorkflowID: "workflow", Position: 2, CompleteTaskOnEnter: true},
		{ID: "unchecked-final", WorkflowID: "workflow", Position: 4},
		{ID: "checked-final-tie", WorkflowID: "workflow", Position: 4, CompleteTaskOnEnter: true},
	}
}

func nextStepWithHigherPosition(steps []WorkflowStep, step *WorkflowStep) *WorkflowStep {
	var next *WorkflowStep
	for i := range steps {
		candidate := &steps[i]
		if candidate.WorkflowID != step.WorkflowID || candidate.Position <= step.Position {
			continue
		}
		if next == nil || candidate.Position < next.Position {
			next = candidate
		}
	}
	return next
}

func TestIsFinishedStep(t *testing.T) {
	build := &WorkflowStep{ID: "build", Name: "Build", Position: 3}
	wfm := &WorkflowStep{ID: "wfm", Name: "Waiting for Merge", Position: 5}
	done := &WorkflowStep{ID: "done", Name: "Done", Position: 6}
	active := &WorkflowStep{ID: "active", Name: "Active", Position: 0}
	retired := &WorkflowStep{ID: "retired", Name: "Retired", Position: 1}
	devLoop := []*WorkflowStep{build, wfm, done}
	lead := []*WorkflowStep{active, retired}
	cases := []struct {
		name  string
		steps []*WorkflowStep
		step  *WorkflowStep
		want  bool
	}{
		{"working step", devLoop, build, false},
		{"waiting for merge", devLoop, wfm, true},
		{"final step", devLoop, done, true},
		{"lead active", lead, active, false},
		{"lead retired", lead, retired, true},
		{"nil step", devLoop, nil, false},
	}
	for _, tc := range cases {
		if got := IsFinishedStep(tc.step, NextStepByPosition(tc.steps, tc.step)); got != tc.want {
			t.Errorf("%s: IsFinishedStep = %v, want %v", tc.name, got, tc.want)
		}
	}
}

func TestIsAgentWorkStep(t *testing.T) {
	autoStart := StepEvents{OnEnter: []OnEnterAction{{Type: OnEnterAutoStartAgent}}}
	review := &WorkflowStep{ID: "review", Name: "Review", Position: 4, Events: autoStart}
	humanReview := &WorkflowStep{ID: "human-review", Name: "Review", Position: 4}
	backlog := &WorkflowStep{ID: "backlog", Name: "Backlog", Position: 0}
	wfm := &WorkflowStep{ID: "wfm", Name: "Waiting for Merge", Position: 5}
	done := &WorkflowStep{ID: "done", Name: "Done", Position: 6, Events: autoStart}
	leadWait := &WorkflowStep{ID: "lead-wait", Name: "Waiting", Position: 0, Events: StepEvents{
		OnChildrenCompleted: []GenericAction{{Type: GenericActionAutoStartAgent}},
	}}
	retired := &WorkflowStep{ID: "retired", Name: "Retired", Position: 1}
	cases := []struct {
		name string
		step *WorkflowStep
		next *WorkflowStep
		lead bool
		want bool
	}{
		{"review that auto-starts a reviewer", review, wfm, false, true},
		{"review waiting for a person", humanReview, wfm, false, false},
		{"backlog", backlog, review, false, false},
		{"waiting for merge", wfm, done, false, false},
		{"final step with auto-start", done, nil, false, false},
		{"lead woken when children complete", leadWait, retired, true, true},
		{"card with only a children-completed hook", leadWait, retired, false, false},
		{"nil step", nil, nil, false, false},
	}
	for _, tc := range cases {
		if got := IsAgentWorkStep(tc.step, tc.next, tc.lead); got != tc.want {
			t.Errorf("%s: IsAgentWorkStep = %v, want %v", tc.name, got, tc.want)
		}
	}
}
