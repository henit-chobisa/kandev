package orchestrator

import (
	"context"
	"time"

	"go.uber.org/zap"

	"github.com/kandev/kandev/internal/task/models"
)

// MetaKeyRestartContinueNotice marks the message Kandev sends to a session
// that was cut off mid-turn, so the UI can show it came from Kandev.
const MetaKeyRestartContinueNotice = "restart_continue_notice"

// cutOffContinueWindow bounds how old a cut may be and still be continued. A
// session cut off days ago was left alone on purpose.
const cutOffContinueWindow = 24 * time.Hour

const cutOffContinuePrompt = "Kandev lost your turn when it restarted or the Mac slept. " +
	"Run git status, re-read your last step, and continue where you stopped."

// continueCutOffSessions sends one "continue" to every session the backend cut
// off mid-turn. Startup reconciliation leaves an interruption marker on such a
// session, and the marker lives until the session accepts a new prompt. The
// marker's token names the cut, so a cut is continued once however often this
// runs, and a failed send is retried on the next tick.
func (s *Service) continueCutOffSessions(ctx context.Context) {
	sessions, err := s.repo.ListActiveTaskSessions(ctx)
	if err != nil {
		s.logger.Warn("continue sweep skipped; active sessions read failed", zap.Error(err))
		return
	}
	for _, session := range sessions {
		if session != nil && session.State == models.TaskSessionStateWaitingForInput {
			s.continueIfCutOff(ctx, session)
		}
	}
}

func (s *Service) continueIfCutOff(ctx context.Context, session *models.TaskSession) {
	task, err := s.repo.GetTask(ctx, session.TaskID)
	if err != nil || task == nil {
		return
	}
	marker, ok := currentCutOffMarker(task, session)
	if !ok || !s.taskIsAtWork(ctx, task) {
		return
	}
	runtimeAbsent := !s.agentManager.IsAgentRunningForSession(ctx, session.ID)
	if s.sessionHasKnownIdleWorkBeyondTurn(ctx, session.ID, runtimeAbsent) {
		return
	}
	metadata := map[string]interface{}{MetaKeyRestartContinueNotice: true}
	if s.deliverOnce(ctx, "restart-continue:"+marker.Token, session, cutOffContinuePrompt, metadata) {
		s.logger.Info("continued a session cut off by a restart",
			zap.String("task_id", task.ID), zap.String("session_id", session.ID))
	}
}

// currentCutOffMarker returns the session's interruption marker when it is
// from this incarnation of the session and recent enough to continue.
func currentCutOffMarker(task *models.Task, session *models.TaskSession) (models.InterruptedSessionMarker, bool) {
	markers, _, err := models.LoadInterruptedSessionMarkers(task.Metadata)
	marker, found := markers[session.ID]
	if err != nil || !found || marker.IncarnationID != session.QueueIncarnationID {
		return marker, false
	}
	cutAt, err := time.Parse(time.RFC3339Nano, marker.InterruptedAt)
	return marker, err == nil && time.Since(cutAt) <= cutOffContinueWindow
}

// deliverOnce sends a Kandev-authored message to a session through the path
// message_task_kandev uses, unless operationID already went out. It reports
// whether this call sent it.
func (s *Service) deliverOnce(
	ctx context.Context,
	operationID string,
	session *models.TaskSession,
	prompt string,
	metadata map[string]interface{},
) bool {
	if s.childEndedMessenger == nil || s.workflowStore == nil {
		return false
	}
	unlock := s.lockChildCompletionOperation(operationID)
	defer unlock()
	if applied, err := s.workflowStore.IsOperationApplied(ctx, operationID); err != nil || applied {
		return false
	}
	if err := s.childEndedMessenger(context.WithoutCancel(ctx), session.TaskID, session, prompt, metadata); err != nil {
		s.logger.Warn("failed to message a session",
			zap.String("session_id", session.ID), zap.String("operation_id", operationID), zap.Error(err))
		return false
	}
	s.markChildCompletionApplied(ctx, session.TaskID, operationID, "kandev-notice")
	return true
}
