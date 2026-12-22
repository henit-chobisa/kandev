package orchestrator

import (
	"context"
	"fmt"
	"time"

	"go.uber.org/zap"

	"github.com/kandev/kandev/internal/events"
	"github.com/kandev/kandev/internal/events/bus"
	"github.com/kandev/kandev/internal/orchestrator/executor"
	"github.com/kandev/kandev/internal/task/models"
	wfmodels "github.com/kandev/kandev/internal/workflow/models"
)

// Session stall detection.
//
// A session is stalled when its task is in a step where its agent runs by
// itself (an auto-start step that is not finished; see
// wfmodels.IsAgentWorkStep), its last
// turn ended stalledAfter ago or longer, and nothing is going on: no turn,
// no pending question, permission or queued message, no LSP lease, no
// background work Kandev tracks, and the agentctl process probe finds no live
// process the agent started during its last turn. A probe that cannot tell
// (ResultUnknown: agent process gone, platform unsupported) counts as no live
// process, so detection falls back to idle-only.
//
// It is raised once per idle period: the dedupe key is the session and its
// last completed turn, so a new turn starts a new period. A lead with
// children still at work is waiting, not stalled, and is skipped.
//
// A hook refusal (a PreToolUse deny) reaches Kandev only as an ordinary
// completed tool call whose output starts "PreToolUse:<tool> hook error:".
// There is no ask and no failure; if the agent then ends its turn and sits
// idle, this detector is what reports it.
const (
	MetaKeySessionStalledNotice = "session_stalled_notice"
	MetaKeySessionStalledTaskID = "stalled_task_id"
)

// SetStalledAfter sets how long an idle session waits before it is reported
// as stalled. Zero or less turns detection off.
func (s *Service) SetStalledAfter(d time.Duration) {
	s.stalledMu.Lock()
	defer s.stalledMu.Unlock()
	s.stalledAfter = d
}

type stalledSession struct {
	task      *models.Task
	session   *models.TaskSession
	turnID    string
	idleSince time.Time
	probe     executor.ProbeResult
}

// detectStalledSessionsOnce is one scan, driven by the idle reaper's tick.
func (s *Service) detectStalledSessionsOnce(ctx context.Context) {
	s.stalledMu.Lock()
	threshold := s.stalledAfter
	s.stalledMu.Unlock()
	if threshold <= 0 || s.repo == nil {
		return
	}
	sessions, err := s.repo.ListActiveTaskSessions(ctx)
	if err != nil {
		s.logger.Warn("stall scan skipped; active sessions read failed", zap.Error(err))
		return
	}
	now := time.Now().UTC()
	live := make(map[string]struct{}, len(sessions))
	for _, session := range sessions {
		if session == nil || session.State != models.TaskSessionStateWaitingForInput {
			continue
		}
		live[session.ID] = struct{}{}
		stalled, ok := s.stalledCandidate(ctx, session, now, threshold)
		if !ok {
			continue
		}
		s.reportStalledSession(ctx, stalled, now)
	}
	s.forgetStalledSessionsExcept(live)
}

func (s *Service) stalledCandidate(
	ctx context.Context,
	session *models.TaskSession,
	now time.Time,
	threshold time.Duration,
) (stalledSession, bool) {
	turn := s.latestCompletedTurn(ctx, session.ID)
	if turn == nil || now.Sub(*turn.CompletedAt) < threshold {
		return stalledSession{}, false
	}
	if s.stalledAlreadyReported(session.ID, turn.ID) {
		return stalledSession{}, false
	}
	task, err := s.repo.GetTask(ctx, session.TaskID)
	if err != nil || task == nil || !s.taskIsAtWork(ctx, task) {
		return stalledSession{}, false
	}
	if s.sessionHasKnownIdleWork(ctx, session.ID) {
		return stalledSession{}, false
	}
	if parked, _ := s.ParkedSnapshot(session.ID); parked {
		return stalledSession{}, false
	}
	probe := s.probeStalledSession(ctx, session.ID)
	if probe == executor.ProbeResultLive {
		return stalledSession{}, false
	}
	return stalledSession{
		task: task, session: session, turnID: turn.ID,
		idleSince: turn.CompletedAt.UTC(), probe: probe,
	}, true
}

func (s *Service) latestCompletedTurn(ctx context.Context, sessionID string) *models.Turn {
	reader, ok := s.repo.(sessionLatestTurnReader)
	if !ok {
		return nil
	}
	turn, err := reader.GetLatestTurnBySessionID(ctx, sessionID)
	if err != nil || turn == nil || turn.CompletedAt == nil || turn.CompletedAt.IsZero() {
		return nil
	}
	return turn
}

// taskIsAtWork reports whether a task's card still expects its agent to work:
// a live, non-archived board task in a step where its agent runs by itself
// (wfmodels.IsAgentWorkStep), and not a lead waiting on children that are
// still at work. A card waiting for a person (Review with no auto-start,
// Backlog) is never stalled.
func (s *Service) taskIsAtWork(ctx context.Context, task *models.Task) bool {
	if task.ArchivedAt != nil || task.IsEphemeral || task.IsFromOffice ||
		models.IsTerminalTaskState(task.State) || task.WorkflowStepID == "" {
		return false
	}
	rows, err := s.repo.ListChildCompletionRows(ctx, task.ID)
	if err != nil || !s.stepIsAgentWork(ctx, task.WorkflowStepID, len(rows) > 0) {
		return false
	}
	for _, row := range rows {
		if !models.IsTerminalTaskState(row.State) && !s.stepIsFinished(ctx, row.WorkflowStepID) {
			return false
		}
	}
	return true
}

// stepIsAgentWork reports whether the agent runs by itself in stepID. An
// unreadable step reads as not work so an unknown card is never reported as
// stalled.
func (s *Service) stepIsAgentWork(ctx context.Context, stepID string, lead bool) bool {
	if s.workflowStepGetter == nil || stepID == "" {
		return false
	}
	step, err := s.workflowStepGetter.GetStep(ctx, stepID)
	if err != nil || step == nil {
		return false
	}
	next, err := s.workflowStepGetter.GetNextStepByPosition(ctx, step.WorkflowID, step.Position)
	if err != nil {
		return false
	}
	return wfmodels.IsAgentWorkStep(step, next, lead)
}

// stepIsFinished reports whether stepID is a finished step. An unreadable
// step reads as finished so an unknown card is never reported as stalled.
func (s *Service) stepIsFinished(ctx context.Context, stepID string) bool {
	if s.workflowStepGetter == nil || stepID == "" {
		return true
	}
	step, err := s.workflowStepGetter.GetStep(ctx, stepID)
	if err != nil || step == nil {
		return true
	}
	next, err := s.workflowStepGetter.GetNextStepByPosition(ctx, step.WorkflowID, step.Position)
	if err != nil {
		return true
	}
	return wfmodels.IsFinishedStep(step, next)
}

func (s *Service) probeStalledSession(ctx context.Context, sessionID string) executor.ProbeResult {
	if s.executor == nil {
		return executor.ProbeResultUnknown
	}
	probeCtx, cancel := s.parkedProbeContext(ctx)
	defer cancel()
	result, err := s.executor.ProbeBackgroundWorkloads(probeCtx, sessionID)
	if err != nil {
		return executor.ProbeResultUnknown
	}
	return result
}

func (s *Service) stalledAlreadyReported(sessionID, turnID string) bool {
	s.stalledMu.Lock()
	defer s.stalledMu.Unlock()
	return s.stalledReported[sessionID] == turnID
}

func (s *Service) markStalledReported(sessionID, turnID string) {
	s.stalledMu.Lock()
	defer s.stalledMu.Unlock()
	if s.stalledReported == nil {
		s.stalledReported = make(map[string]string)
	}
	s.stalledReported[sessionID] = turnID
}

func (s *Service) forgetStalledSessionsExcept(live map[string]struct{}) {
	s.stalledMu.Lock()
	defer s.stalledMu.Unlock()
	for sessionID := range s.stalledReported {
		if _, ok := live[sessionID]; !ok {
			delete(s.stalledReported, sessionID)
		}
	}
}

// StalledOccurrenceID is the dedupe key of one stall: the session and the
// turn whose end started the idle period.
func StalledOccurrenceID(sessionID, turnID string) string {
	return sessionID + ":stalled:" + turnID
}

func (s *Service) reportStalledSession(ctx context.Context, stalled stalledSession, now time.Time) {
	s.markStalledReported(stalled.session.ID, stalled.turnID)
	idleMinutes := int(now.Sub(stalled.idleSince) / time.Minute)
	occurrenceID := StalledOccurrenceID(stalled.session.ID, stalled.turnID)
	s.logger.Info("session stalled",
		zap.String("task_id", stalled.task.ID),
		zap.String("session_id", stalled.session.ID),
		zap.Int("idle_minutes", idleMinutes),
		zap.String("background_probe", string(stalled.probe)))
	if s.eventBus != nil {
		data := map[string]interface{}{
			metaKeyTaskID:      stalled.task.ID,
			metaKeySessionID:   stalled.session.ID,
			"turn_id":          stalled.turnID,
			"occurrence_id":    occurrenceID,
			"idle_since":       stalled.idleSince.Format(time.RFC3339Nano),
			"idle_minutes":     idleMinutes,
			"background_probe": string(stalled.probe),
		}
		if err := s.eventBus.Publish(ctx, events.SessionStalled,
			bus.NewEvent(events.SessionStalled, "orchestrator", data)); err != nil {
			s.logger.Warn("publish session.stalled failed",
				zap.String("session_id", stalled.session.ID), zap.Error(err))
		}
	}
	s.notifyParentOfStalledChild(ctx, stalled, occurrenceID, idleMinutes)
}

// notifyParentOfStalledChild asks a lead to wake a stalled child card. It
// rides the child-ended messenger, so a busy lead gets it queued.
func (s *Service) notifyParentOfStalledChild(ctx context.Context, stalled stalledSession, occurrenceID string, idleMinutes int) {
	child := stalled.task
	if child.ParentID == "" || s.childEndedMessenger == nil || s.workflowStore == nil {
		return
	}
	parent, session, ok := s.childEndedRecipient(ctx, child.ParentID)
	if !ok {
		return
	}
	operationID := "child-stalled:" + occurrenceID
	unlock := s.lockChildCompletionOperation(operationID)
	defer unlock()
	applied, err := s.workflowStore.IsOperationApplied(ctx, operationID)
	if err != nil || applied {
		return
	}
	metadata := map[string]interface{}{
		MetaKeySessionStalledNotice: true,
		MetaKeySessionStalledTaskID: child.ID,
		"sender_task_id":            child.ID,
		"sender_task_title":         child.Title,
	}
	deliveryCtx := context.WithoutCancel(ctx)
	if err := s.childEndedMessenger(deliveryCtx, parent.ID, session, stalledChildPrompt(child, idleMinutes), metadata); err != nil {
		s.logger.Warn("child stalled: failed to message parent",
			zap.String("parent_task_id", parent.ID),
			zap.String("child_task_id", child.ID),
			zap.Error(err))
		return
	}
	s.markChildCompletionApplied(ctx, parent.ID, operationID, "child-stalled")
}

func stalledChildPrompt(child *models.Task, idleMinutes int) string {
	return fmt.Sprintf(
		"Child task [%s](/t/%s) looks stalled: it has been idle for %d minutes in a working step, with no question, "+
			"no permission request and no live background process. A hook refusal or a dead background job can cause this. "+
			"Wake the card: read its last messages, then send it what it needs with message_task_kandev, or fix the work yourself. "+
			"Then continue.",
		child.Title, child.ID, idleMinutes,
	)
}
