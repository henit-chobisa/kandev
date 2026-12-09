package orchestrator

import (
	"context"
	"time"

	"go.uber.org/zap"

	"github.com/kandev/kandev/internal/orchestrator/executor"
	"github.com/kandev/kandev/internal/task/models"
)

// Idle-open-turn watchdog.
//
// An agent can start a turn on its own (a subagent hand-back, a
// task-notification). The backend opens a turn for that output (a delivery turn or a plain one), and
// only the transport's terminal closes it. When a transport never emits that
// terminal, the turn stays open, the session stays RUNNING, new prompts are
// refused as busy, and a step_complete accepted during the turn is never
// applied. A manual card move can also leave such a turn open on a
// WAITING_FOR_INPUT session, where later agent-started output would join it.
//
// This watchdog is the backend safety net. Unlike the stuck-signal watchdog it
// needs no signal: it closes any open turn once the turn has had
// no agent activity for idleOpenTurnThreshold, no prompt is in flight, and
// nothing is still running (tools, background work, permissions,
// clarifications, queued messages). It then returns the session to
// WAITING_FOR_INPUT and applies any pending step_complete.
const (
	idleOpenTurnThreshold  = 120 * time.Second
	idleOpenTurnScanBudget = 10 * time.Second
)

// idleAgentStartedTurnReleaser is implemented by backendapp.lifecycleAdapter.
// It reports false while a prompt is in flight; otherwise it returns an
// execution a wakeup turn flipped to Running back to Ready.
type idleAgentStartedTurnReleaser interface {
	ReleaseIdleAgentStartedTurn(ctx context.Context, sessionID string) (bool, error)
}

type turnAgentActivityReader interface {
	GetLastAgentActivityForTurn(ctx context.Context, sessionID, turnID string) (time.Time, error)
}

type turnMessageLister interface {
	ListMessagesByTurnID(ctx context.Context, turnID string) ([]*models.Message, error)
}

func (s *Service) reclaimIdleOpenTurnsOnce(ctx context.Context) {
	lister, ok := s.repo.(stuckSignalSessionLister)
	if !ok || s.turnService == nil {
		return
	}
	sessions, err := lister.ListStepSignalWatchdogSessions(ctx)
	if err != nil {
		s.logger.Warn("idle-open-turn watchdog: list active sessions failed; tick skipped", zap.Error(err))
		return
	}
	scanCtx, cancel := context.WithTimeout(ctx, idleOpenTurnScanBudget)
	defer cancel()
	for _, session := range sessions {
		if scanCtx.Err() != nil {
			return
		}
		s.closeIdleOpenTurnIfDue(scanCtx, session, time.Now().UTC())
	}
}

func (s *Service) closeIdleOpenTurnIfDue(ctx context.Context, session *models.TaskSession, now time.Time) {
	if session == nil || session.ID == "" || session.IsPassthrough || !idleOpenTurnSessionState(session.State) {
		return
	}
	turn, err := s.turnService.GetActiveTurn(ctx, session.ID)
	if err != nil || turn == nil {
		return
	}
	if !s.idleOpenTurnQuiet(ctx, session.ID, turn, now) {
		return
	}

	guard := s.lockCancelInFlightGuard(session.ID)
	defer guard.release()
	ctx = withWorkflowProfileSwitchGuardHeld(ctx, session.ID, "")
	if s.isCancelInFlight(session.ID) || s.isSessionResetInProgress(session.ID) ||
		s.isQueuedDispatchInFlight(session.ID) || s.isSteerInFlight(session.ID) {
		return
	}
	if activeID, err := s.peekActiveTurnID(ctx, session.ID); err != nil || activeID != turn.ID {
		return
	}
	if !s.idleOpenTurnQuiet(ctx, session.ID, turn, now) {
		return
	}
	latest, err := s.repo.GetTaskSession(ctx, session.ID)
	if err != nil || latest == nil || !idleOpenTurnSessionState(latest.State) {
		return
	}
	releaser, ok := s.agentManager.(idleAgentStartedTurnReleaser)
	if !ok {
		return
	}
	if released, err := releaser.ReleaseIdleAgentStartedTurn(ctx, session.ID); err != nil || !released {
		return
	}

	s.logger.Warn("idle-open-turn watchdog: closing an agent-started turn the transport never terminated",
		zap.String("task_id", latest.TaskID),
		zap.String("session_id", latest.ID),
		zap.String("turn_id", turn.ID),
		zap.String("session_state", string(latest.State)),
		zap.String("agent_profile_id", latest.AgentProfileID),
		zap.String("agent_execution_id", latest.AgentExecutionID),
		zap.Duration("threshold", idleOpenTurnThreshold))
	if err := s.completeTurnForTaskSessionCheckedOwned(ctx, latest.TaskID, latest.ID, turn.ID); err != nil {
		s.logger.Warn("idle-open-turn watchdog: turn was superseded before it could be closed",
			zap.String("session_id", latest.ID), zap.String("turn_id", turn.ID), zap.Error(err))
		return
	}
	if latest.State != models.TaskSessionStateWaitingForInput {
		updated := s.updateTaskSessionState(ctx, latest.TaskID, latest.ID, models.TaskSessionStateWaitingForInput, "", false, latest)
		if updated == nil || updated.State != models.TaskSessionStateWaitingForInput {
			return
		}
	}
	signal, ok := models.LoadPendingStepSignal(latest.Metadata)
	if !ok {
		return
	}
	task, err := s.repo.GetTask(ctx, latest.TaskID)
	if err != nil || task == nil || stuckSignalDispositionFor(task, latest, signal) != stuckSignalReclaimable {
		return
	}
	s.reconcileStepCompletionSignalLocked(ctx, task.ID, latest.ID, signal.StepID)
}

func idleOpenTurnSessionState(state models.TaskSessionState) bool {
	return state == models.TaskSessionStateRunning || state == models.TaskSessionStateStarting ||
		state == models.TaskSessionStateWaitingForInput
}

// idleOpenTurnQuiet fails closed: any read it cannot make counts as activity.
func (s *Service) idleOpenTurnQuiet(ctx context.Context, sessionID string, turn *models.Turn, now time.Time) bool {
	if s.foregroundPromptInFlight(sessionID) ||
		s.sessionHasKnownIdleWorkBeyondTurn(ctx, sessionID, false) {
		return false
	}
	last := turn.StartedAt
	if reader, ok := s.repo.(turnAgentActivityReader); ok {
		at, err := reader.GetLastAgentActivityForTurn(ctx, sessionID, turn.ID)
		if err != nil {
			return false
		}
		if at.After(last) {
			last = at
		}
	}
	if reader, ok := s.agentManager.(promptActivitySessionReader); ok {
		_, _, _, at, err := reader.GetPromptActivityForSession(ctx, sessionID)
		if err != nil && !executor.IsNoExecutionForSessionError(err) {
			return false
		}
		if at.After(last) {
			last = at
		}
	}
	if now.Sub(last) < idleOpenTurnThreshold {
		return false
	}
	return !s.turnHasRunningTool(ctx, turn.ID)
}

func (s *Service) foregroundPromptInFlight(sessionID string) bool {
	ta := s.lockTurnActivity(sessionID, false)
	if ta == nil {
		return false
	}
	defer ta.mu.Unlock()
	return ta.promptInFlight || ta.dispatchInFlightGeneration != 0
}

func (s *Service) turnHasRunningTool(ctx context.Context, turnID string) bool {
	lister, ok := s.repo.(turnMessageLister)
	if !ok {
		return true
	}
	messages, err := lister.ListMessagesByTurnID(ctx, turnID)
	if err != nil {
		return true
	}
	for _, message := range messages {
		if message == nil || message.Metadata == nil {
			continue
		}
		if _, isTool := message.Metadata["tool_call_id"]; !isTool {
			continue
		}
		switch status, _ := message.Metadata["status"].(string); status {
		case "running", "pending", "in_progress":
			return true
		}
	}
	return false
}
