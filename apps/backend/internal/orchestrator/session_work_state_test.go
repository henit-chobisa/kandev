package orchestrator

import (
	"testing"
	"time"

	"github.com/kandev/kandev/internal/task/models"
)

func TestDeriveWorkState(t *testing.T) {
	running := workStateSignals{state: models.TaskSessionStateRunning, agentRunning: true, turnOpen: true, cardExpectsWork: true}
	idleAtWork := workStateSignals{state: models.TaskSessionStateWaitingForInput, agentRunning: true, cardExpectsWork: true}
	with := func(base workStateSignals, change func(*workStateSignals)) workStateSignals {
		change(&base)
		return base
	}
	cases := []struct {
		name    string
		signals workStateSignals
		want    SessionWorkState
	}{
		{"turn open and recent events", running, WorkStateWorking},
		{"turn open, no event for 11 minutes", with(running, func(s *workStateSignals) { s.quietFor = 11 * time.Minute }), WorkStateStuck},
		{"turn open but the process is gone", with(running, func(s *workStateSignals) { s.agentRunning = false }), WorkStateDead},
		{"question for the owner", with(running, func(s *workStateSignals) { s.asksOwner = true }), WorkStateWaitingOnOwner},
		{"question to the parent, silent for an hour", with(running, func(s *workStateSignals) { s.asksParent, s.quietFor = true, time.Hour }), WorkStateWaitingOnParent},
		{"failed session", with(running, func(s *workStateSignals) { s.state = models.TaskSessionStateFailed }), WorkStateDead},
		{"completed session", with(running, func(s *workStateSignals) { s.state = models.TaskSessionStateCompleted }), WorkStateDone},
		{"between turns in a work step", idleAtWork, WorkStateWorking},
		{"between turns in a work step for 30 minutes", with(idleAtWork, func(s *workStateSignals) { s.quietFor = 30 * time.Minute }), WorkStateStuck},
		{"idle in a step the owner works", with(idleAtWork, func(s *workStateSignals) { s.cardExpectsWork = false }), WorkStateDone},
		{"idle with mail waiting", with(idleAtWork, func(s *workStateSignals) { s.cardExpectsWork, s.mailPending = false, true }), WorkStateWorking},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := deriveWorkState(tc.signals); got != tc.want {
				t.Fatalf("work state = %q, want %q", got, tc.want)
			}
		})
	}
}
