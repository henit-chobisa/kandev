package orchestrator

import (
	"context"
	"time"

	"github.com/kandev/kandev/internal/task/models"
)

// SessionWorkState is the one answer to "what is this session doing", derived
// by code from the session's state and what is pending around it. Callers
// quote it and never infer "running" from the task column.
type SessionWorkState string

const (
	WorkStateWorking         SessionWorkState = "working"
	WorkStateWaitingOnParent SessionWorkState = "waiting_on_parent"
	WorkStateWaitingOnOwner  SessionWorkState = "waiting_on_owner"
	WorkStateDone            SessionWorkState = "done"
	WorkStateStuck           SessionWorkState = "stuck"
	WorkStateDead            SessionWorkState = "dead"
)

// workStateStuckAfter is how long a session may stay quiet while its card
// expects work before it reads as stuck.
const workStateStuckAfter = 10 * time.Minute

// workStateSignals is everything the derivation reads.
type workStateSignals struct {
	state           models.TaskSessionState
	agentRunning    bool
	asksParent      bool // an open question to the parent Lead
	asksOwner       bool // an open question or permission request for the owner
	mailPending     bool // a queued message not yet delivered
	cardExpectsWork bool // the card is in a step where the agent works by itself
	quietFor        time.Duration
	turnOpen        bool
}

func deriveWorkState(in workStateSignals) SessionWorkState {
	switch in.state {
	case models.TaskSessionStateFailed, models.TaskSessionStateCancelled:
		return WorkStateDead
	case models.TaskSessionStateCompleted:
		return WorkStateDone
	}
	if in.turnOpen && !in.agentRunning {
		return WorkStateDead
	}
	switch {
	case in.asksParent:
		return WorkStateWaitingOnParent
	case in.asksOwner:
		return WorkStateWaitingOnOwner
	case !in.turnOpen && !in.mailPending && !in.cardExpectsWork:
		return WorkStateDone
	case in.quietFor >= workStateStuckAfter:
		return WorkStateStuck
	}
	return WorkStateWorking
}

// SessionWorkState derives the work state of one session from live signals.
func (s *Service) SessionWorkState(ctx context.Context, session *models.TaskSession) SessionWorkState {
	signals := workStateSignals{state: session.State}
	signals.agentRunning = s.agentManager.IsAgentRunningForSession(ctx, session.ID)
	signals.asksParent, signals.asksOwner = s.openQuestions(ctx, session.ID)
	signals.mailPending, _ = s.messageQueue.HasPendingForSession(ctx, session.ID)
	if task, err := s.repo.GetTask(ctx, session.TaskID); err == nil && task != nil {
		signals.cardExpectsWork = s.taskIsAtWork(ctx, task)
	}
	signals.turnOpen, signals.quietFor = s.sessionQuietness(ctx, session)
	return deriveWorkState(signals)
}

// openQuestions reports whether the session waits on its parent Lead or on
// the owner. A question to the parent is a clarification flagged as one.
func (s *Service) openQuestions(ctx context.Context, sessionID string) (parent, owner bool) {
	questions, _ := s.repo.FindActiveClarificationMessagesBySessionID(ctx, sessionID)
	for _, question := range questions {
		if asked, _ := question.Metadata[models.MetaKeyParentQuestion].(bool); asked {
			parent = true
		} else {
			owner = true
		}
	}
	permissions, _ := s.agentManager.ListPendingPermissionsBySessionID(ctx, sessionID)
	return parent, owner || len(permissions) > 0
}

// sessionQuietness reports whether a turn is open and how long the session
// has been quiet: since the turn's last agent event, or, between turns, since
// the last turn ended.
func (s *Service) sessionQuietness(ctx context.Context, session *models.TaskSession) (turnOpen bool, quietFor time.Duration) {
	now := time.Now()
	if s.turnService != nil {
		if turn, err := s.turnService.GetActiveTurn(ctx, session.ID); err == nil && turn != nil {
			quietSince := turn.StartedAt
			if reader, ok := s.repo.(turnAgentActivityReader); ok {
				if at, err := reader.GetLastAgentActivityForTurn(ctx, session.ID, turn.ID); err == nil && at.After(quietSince) {
					quietSince = at
				}
			}
			return true, now.Sub(quietSince)
		}
	}
	if turn := s.latestCompletedTurn(ctx, session.ID); turn != nil {
		return false, now.Sub(*turn.CompletedAt)
	}
	return false, now.Sub(session.UpdatedAt)
}
