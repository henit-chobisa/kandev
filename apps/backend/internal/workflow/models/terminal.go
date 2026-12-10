package models

import "strings"

// IsFinalStep reports whether no workflow step follows step by position.
// A step tied at the maximum position is also final.
func IsFinalStep(step, nextStep *WorkflowStep) bool {
	if step == nil {
		return false
	}
	return nextStep == nil || nextStep.Position <= step.Position
}

// IsFinishedStep reports whether a task in step has nothing left for its
// agent to do: the workflow's final step, or a hand-off step named "Waiting
// for Merge" or "Retired". Notifications use it to tell a finished card from
// one that is still at work.
func IsFinishedStep(step, nextStep *WorkflowStep) bool {
	if step == nil {
		return false
	}
	if IsFinalStep(step, nextStep) {
		return true
	}
	switch strings.ToLower(strings.TrimSpace(step.Name)) {
	case "waiting for merge", "retired":
		return true
	}
	return false
}

// IsAgentWorkStep reports whether a task in step expects its agent to be
// working: the step is not finished and the agent runs there by itself, by an
// on_enter auto_start_agent, or, for a lead (a task with children), an
// on_children_completed auto_start_agent. A step a person must act on
// (Backlog, a Review with no auto-start) is not agent work.
func IsAgentWorkStep(step, nextStep *WorkflowStep, lead bool) bool {
	if step == nil || IsFinishedStep(step, nextStep) {
		return false
	}
	if step.HasOnEnterAction(OnEnterAutoStartAgent) {
		return true
	}
	if !lead {
		return false
	}
	for _, action := range step.Events.OnChildrenCompleted {
		if action.Type == GenericActionAutoStartAgent {
			return true
		}
	}
	return false
}

// NextStepByPosition returns the step that follows step in steps, or nil when
// step is the last one. steps is a workflow's full step list.
func NextStepByPosition(steps []*WorkflowStep, step *WorkflowStep) *WorkflowStep {
	if step == nil {
		return nil
	}
	var next *WorkflowStep
	for _, candidate := range steps {
		if candidate == nil || candidate.ID == step.ID || candidate.Position <= step.Position {
			continue
		}
		if next == nil || candidate.Position < next.Position {
			next = candidate
		}
	}
	return next
}

// CompletesTaskOnEnter reports whether a workflow step is both final and
// configured to complete its task on entry.
func CompletesTaskOnEnter(step, nextStep *WorkflowStep) bool {
	return IsFinalStep(step, nextStep) && step.CompleteTaskOnEnter
}

// FinalStepSQL returns a SQL predicate for an aliased workflow_steps row.
// The alias is an internal SQL identifier supplied by the caller.
func FinalStepSQL(alias string) string {
	return `(NOT EXISTS (
		SELECT 1 FROM workflow_steps AS completion_successor
		WHERE completion_successor.workflow_id = ` + alias + `.workflow_id
		  AND completion_successor.position > ` + alias + `.position
	))`
}

// CompletingStepSQL returns a SQL predicate for an aliased workflow_steps row.
// The alias is an internal SQL identifier supplied by the caller.
func CompletingStepSQL(alias string) string {
	return `(` + alias + `.complete_task_on_enter = 1 AND ` + FinalStepSQL(alias) + `)`
}

// IsTerminalStepName recognizes the existing built-in terminal column names.
func IsTerminalStepName(name string) bool {
	switch strings.ToLower(strings.TrimSpace(name)) {
	case "done", "complete", "completed", "approved":
		return true
	default:
		return false
	}
}
