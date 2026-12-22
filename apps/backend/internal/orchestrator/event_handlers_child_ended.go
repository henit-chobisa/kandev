package orchestrator

import (
	"context"
	"fmt"

	"go.uber.org/zap"

	"github.com/kandev/kandev/internal/task/models"
	v1 "github.com/kandev/kandev/pkg/api/v1"
)

// Metadata on the parent's message, so the UI can show it came from Kandev
// rather than from the child's agent.
const (
	MetaKeyChildEndedNotice = "child_ended_notice"
	MetaKeyChildEndedTaskID = "child_task_id"
	MetaKeyChildEndedState  = "child_task_state"
)

// ChildEndedMessenger delivers a Kandev-authored message to a task's session
// through the same queue-or-start path message_task_kandev uses. It lives in
// the MCP handlers, which import this package, so it is injected.
type ChildEndedMessenger func(
	ctx context.Context,
	taskID string,
	session *models.TaskSession,
	prompt string,
	metadata map[string]interface{},
) error

// SetChildEndedMessenger wires the delivery path for child-ended notices.
func (s *Service) SetChildEndedMessenger(messenger ChildEndedMessenger) {
	s.childEndedMessenger = messenger
}

// notifyParentOfEndedChild tells a parent that a child ended without
// completing. on_children_completed requires every child to succeed, so
// without this message a parent waits forever on a failed or cancelled child.
func (s *Service) notifyParentOfEndedChild(ctx context.Context, childID string, state v1.TaskState) {
	if !models.IsTerminalTaskState(state) || state == v1.TaskStateCompleted {
		return
	}
	if s.childEndedMessenger == nil || s.workflowStore == nil {
		return
	}
	child, err := s.repo.GetTask(ctx, childID)
	if err != nil || child.ParentID == "" {
		return
	}
	parent, session, ok := s.childEndedRecipient(ctx, child.ParentID)
	if !ok {
		return
	}

	operationID := fmt.Sprintf("child-ended:%s:%s", child.ID, state)
	unlock := s.lockChildCompletionOperation(operationID)
	defer unlock()
	applied, err := s.workflowStore.IsOperationApplied(ctx, operationID)
	if err != nil || applied {
		return
	}

	metadata := map[string]interface{}{
		MetaKeyChildEndedNotice: true,
		MetaKeyChildEndedTaskID: child.ID,
		MetaKeyChildEndedState:  string(state),
		"sender_task_id":        child.ID,
		"sender_task_title":     child.Title,
	}
	// The child's terminal transition may come from a cancelled request; the
	// parent must still hear about it.
	deliveryCtx := context.WithoutCancel(ctx)
	if err := s.childEndedMessenger(deliveryCtx, parent.ID, session, childEndedPrompt(child, state), metadata); err != nil {
		s.logger.Warn("child ended: failed to message parent",
			zap.String("parent_task_id", parent.ID),
			zap.String("child_task_id", child.ID),
			zap.Error(err))
		return
	}
	s.markChildCompletionApplied(ctx, parent.ID, operationID, "child-ended")
}

// childEndedRecipient returns the parent and its active session when the
// parent can still act on the news. Office parents are left to Office's
// scheduler, which wakes its own runners on child and blocker outcomes.
func (s *Service) childEndedRecipient(ctx context.Context, parentID string) (*models.Task, *models.TaskSession, bool) {
	parent, err := s.repo.GetTask(ctx, parentID)
	if err != nil || parent == nil {
		return nil, nil, false
	}
	if parent.IsEphemeral || parent.IsFromOffice || parent.ArchivedAt != nil ||
		models.IsTerminalTaskState(parent.State) {
		return nil, nil, false
	}
	session, err := s.repo.GetActiveTaskSessionByTaskID(ctx, parentID)
	if err != nil || session == nil {
		return nil, nil, false
	}
	return parent, session, true
}

func childEndedPrompt(child *models.Task, state v1.TaskState) string {
	return fmt.Sprintf(
		"Child task [%s](/t/%s) ended as %s. Your wake for completed children will not fire while it stays under you. "+
			"Decide: send it a fresh brief as a new child, fix the work yourself, or archive it with archive_task_kandev. Then continue.",
		child.Title, child.ID, state,
	)
}
