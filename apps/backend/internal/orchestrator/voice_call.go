package orchestrator

import (
	"context"
	"fmt"

	"github.com/kandev/kandev/internal/task/models"
	"github.com/kandev/kandev/internal/voicecall"
	wfmodels "github.com/kandev/kandev/internal/workflow/models"
)

// VoiceCalls is the voice call service, as the orchestrator sees it. While a
// call holds a session, typed messages and Stop go to the call.
type VoiceCalls interface {
	IsOnCall(sessionID string) bool
	CallID(sessionID string) string
	TypeIntoCall(ctx context.Context, sessionID, text string) error
	Cancel(ctx context.Context, sessionID string) error
	// TakeSettleOnly reports an idle mark that ended no agent turn.
	TakeSettleOnly(sessionID string) bool
	HasWaitingCall(sessionID string) bool
	StartWaitingCall(sessionID string)
	CancelWaitingCall(ctx context.Context, sessionID, reason string)
}

// SetVoiceCalls wires the voice call service in.
func (s *Service) SetVoiceCalls(calls VoiceCalls) {
	s.voiceCalls = calls
	if s.executor != nil {
		s.executor.SetVoiceCalls(calls)
	}
}

func (s *Service) isOnVoiceCall(sessionID string) bool {
	return s.voiceCalls != nil && s.voiceCalls.IsOnCall(sessionID)
}

// VoiceCallID returns the id of the call that holds the session, or "".
func (s *Service) VoiceCallID(sessionID string) string {
	if s.voiceCalls == nil {
		return ""
	}
	return s.voiceCalls.CallID(sessionID)
}

func (s *Service) hasWaitingVoiceCall(sessionID string) bool {
	return s.voiceCalls != nil && s.voiceCalls.HasWaitingCall(sessionID)
}

func (s *Service) startWaitingVoiceCall(sessionID string) {
	if s.hasWaitingVoiceCall(sessionID) {
		s.voiceCalls.StartWaitingCall(sessionID)
	}
}

// continueWaitingVoiceCall decides about a waiting call after the finished turn
// moved the task. A step that starts its own turn keeps the call waiting for it;
// any other step leaves the agent idle, so the call starts now. A move that
// ended the session cancels the call.
func (s *Service) continueWaitingVoiceCall(ctx context.Context, taskID, sessionID string) {
	if !s.hasWaitingVoiceCall(sessionID) {
		return
	}
	session, err := s.repo.GetTaskSession(ctx, sessionID)
	if err != nil || isTerminalSessionState(session.State) {
		s.voiceCalls.CancelWaitingCall(ctx, sessionID, "the task moved")
		return
	}
	if session.State == models.TaskSessionStateWaitingForInput && !s.stepStartsATurn(ctx, taskID) {
		s.voiceCalls.StartWaitingCall(sessionID)
	}
}

// stepStartsATurn reports whether entering the task's step prompts the agent.
func (s *Service) stepStartsATurn(ctx context.Context, taskID string) bool {
	task, err := s.repo.GetTask(ctx, taskID)
	if err != nil || s.workflowStepGetter == nil || task.WorkflowStepID == "" {
		return false
	}
	step, err := s.workflowStepGetter.GetStep(ctx, task.WorkflowStepID)
	return err == nil && step != nil && step.HasOnEnterAction(wfmodels.OnEnterAutoStartAgent)
}

func (s *Service) hasQueuedMessage(ctx context.Context, sessionID string) bool {
	if s.messageQueue == nil {
		return false
	}
	pending, err := s.messageQueue.HasPendingForSession(ctx, sessionID)
	return err != nil || pending
}

// settleVoiceCallIdle handles the ready event a call publishes when it can take
// input and no agent turn ran: no turn completes and no workflow step follows.
func (s *Service) settleVoiceCallIdle(ctx context.Context, taskID, sessionID string, session *models.TaskSession) bool {
	if s.voiceCalls == nil || !s.voiceCalls.TakeSettleOnly(sessionID) {
		return false
	}
	if !s.drainQueuedBeforeWorkflowTransition(ctx, taskID, sessionID, session) {
		s.setSessionWaitingForInput(ctx, taskID, sessionID, session)
	}
	return true
}

// AuthorizeVoiceCall rejects a caller who may not prompt the session.
func (s *Service) AuthorizeVoiceCall(ctx context.Context, sessionID string) error {
	return s.authorizeSessionPrompt(ctx, sessionID)
}

// VoiceCallFacts reports what a voice call needs to know about a session.
func (s *Service) VoiceCallFacts(ctx context.Context, sessionID string) (voicecall.Facts, error) {
	session, err := s.repo.GetTaskSession(ctx, sessionID)
	if err != nil {
		return voicecall.Facts{}, fmt.Errorf("load session: %w", err)
	}
	task, err := s.repo.GetTask(ctx, session.TaskID)
	if err != nil {
		return voicecall.Facts{}, fmt.Errorf("load task: %w", err)
	}
	facts := voicecall.Facts{
		TaskID:    task.ID,
		TaskTitle: task.Title,
		Supported: !session.IsPassthrough && !isAutomatedConversation(task),
		Idle:      session.State == models.TaskSessionStateWaitingForInput,
		Working: session.State == models.TaskSessionStateRunning ||
			session.State == models.TaskSessionStateStarting,
	}
	facts.Started = session.State != models.TaskSessionStateCreated && !isTerminalSessionState(session.State)
	facts.HasOpenAsk = s.sessionHasOpenAsk(ctx, sessionID)
	return facts, nil
}

// isAutomatedConversation reports a conversation a coordinator or a plugin owns.
func isAutomatedConversation(task *models.Task) bool {
	if models.StringFromAny(task.Metadata[models.MetaKeyCoordinatorID]) != "" {
		return true
	}
	return models.StringFromAny(task.Metadata[models.MetaKeyManagedByPlugin]) != ""
}

// sessionHasOpenAsk reports a question or a permission request the owner has
// not answered.
func (s *Service) sessionHasOpenAsk(ctx context.Context, sessionID string) bool {
	if s.sessionHasPendingClarification(ctx, sessionID) {
		return true
	}
	permissions, err := s.agentManager.ListPendingPermissionsBySessionID(ctx, sessionID)
	// An error means no running agent, which has nothing to ask.
	return err == nil && len(permissions) > 0
}

// EnsureVoiceCallAgent resumes the session's agent when it was suspended.
func (s *Service) EnsureVoiceCallAgent(ctx context.Context, sessionID string) error {
	session, err := s.repo.GetTaskSession(ctx, sessionID)
	if err != nil {
		return fmt.Errorf("load session: %w", err)
	}
	return s.ensureSessionRunning(ctx, sessionID, session, launchOriginManual)
}

// MarkVoiceCallSessionBusy shows the session as working, so messages typed
// meanwhile are queued.
func (s *Service) MarkVoiceCallSessionBusy(ctx context.Context, taskID, sessionID string) {
	s.setSessionRunning(ctx, taskID, sessionID)
}
