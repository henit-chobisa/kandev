package orchestrator

import (
	"context"
	"errors"
	"slices"
	"sync"
	"time"

	"github.com/kandev/kandev/internal/task/models"
)

const (
	restartBudgetLimit  = 3
	restartBudgetWindow = 10 * time.Minute
)

// ErrRestartBudgetExhausted refuses an automatic restart of an agent that has
// already been restarted restartBudgetLimit times within restartBudgetWindow.
var ErrRestartBudgetExhausted = errors.New(
	"the agent was restarted 3 times in 10 minutes and has stopped; resume it to try again")

// restartBudget keeps a crash loop from restarting an agent for ever. Once a
// session spends its budget it stays dead until a person resumes it.
type restartBudget struct {
	mu       sync.Mutex
	restarts map[string][]time.Time
	dead     map[string]bool
}

// spend records one automatic restart of the session and reports whether it
// fits the budget.
func (b *restartBudget) spend(sessionID string, now time.Time) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.dead[sessionID] {
		return false
	}
	recent := slices.DeleteFunc(b.restarts[sessionID], func(at time.Time) bool {
		return now.Sub(at) > restartBudgetWindow
	})
	if len(recent) >= restartBudgetLimit {
		b.bury(sessionID)
		return false
	}
	if b.restarts == nil {
		b.restarts = make(map[string][]time.Time)
	}
	b.restarts[sessionID] = append(recent, now)
	return true
}

func (b *restartBudget) bury(sessionID string) {
	if b.dead == nil {
		b.dead = make(map[string]bool)
	}
	b.dead[sessionID] = true
	delete(b.restarts, sessionID)
}

// forgive gives a session its full budget back, because a person resumed it.
func (b *restartBudget) forgive(sessionID string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	delete(b.dead, sessionID)
	delete(b.restarts, sessionID)
}

// spendRestartBudget charges an automatic restart of a session against its
// budget. A session over budget fails like any other launch failure, so its
// card shows the error and its parent hears the child ended. A person's
// resume refills the budget.
func (s *Service) spendRestartBudget(
	ctx context.Context,
	taskID, sessionID, origin string,
	session *models.TaskSession,
) error {
	switch launchOrigin(origin) {
	case launchOriginManual:
		s.restartBudget.forgive(sessionID)
	case launchOriginAutomatic:
		if !s.restartBudget.spend(sessionID, time.Now()) {
			return s.handleSessionPreparationFailure(ctx, taskID, sessionID, ErrRestartBudgetExhausted, session)
		}
	}
	return nil
}
