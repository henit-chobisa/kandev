package acpv2

import (
	"time"

	wire "github.com/coder/acp-go-sdk/experimental/v2"
	"github.com/kandev/kandev/internal/agentctl/types/streams"
)

// defaultAsyncTurnIdleDebounce is how long an agent-started turn must stay idle
// before the adapter closes it. A quick idle -> running flip (a hand-back that
// starts the next turn at once) cancels it.
const defaultAsyncTurnIdleDebounce = 2 * time.Second

// asyncTurn tracks a turn the agent started on its own (a subagent hand-back,
// a task-notification): there is no prompt, so a.turn is nil and the
// running -> idle state pair is the only end-of-turn evidence.
type asyncTurn struct {
	active  bool
	session wire.SessionID
	seq     uint64
}

// observeAsyncTurn runs under a.mu for a root state update with no prompt open.
func (a *Adapter) observeAsyncTurn(update *wire.StateUpdate) {
	switch update.State {
	case wire.StateRunning, wire.StateRequiresAction:
		a.async.active = true
		a.async.session = a.session
		a.async.seq++
	case wire.StateIdle:
		if !a.async.active {
			return
		}
		reason, _ := update.StopReason.Get()
		a.armAsyncTurnComplete(a.async.seq, string(reason))
	}
}

// resetAsyncTurn drops any pending agent-started turn; a prompt now owns the session.
func (a *Adapter) resetAsyncTurn() {
	a.async.active = false
	a.async.seq++
}

func (a *Adapter) armAsyncTurnComplete(seq uint64, reason string) {
	time.AfterFunc(a.asyncIdleDebounce, func() {
		a.project(func(batch *eventBatch) {
			a.emitAsyncTurnComplete(seq, reason, batch)
		})
	})
}

func (a *Adapter) emitAsyncTurnComplete(seq uint64, reason string, batch *eventBatch) {
	if a.ctx.Err() != nil || a.turn != nil || !a.async.active || a.async.seq != seq || a.async.session != a.session {
		return
	}
	if a.state.foregroundToolRunning() {
		// Silence is not completion while a tool call is still running; look again later.
		a.armAsyncTurnComplete(seq, reason)
		return
	}
	a.async.active = false
	// This close settles the unsolicited turn too, so a later idle frame cannot close it twice.
	a.state.unsolicitedRunning = false
	a.state.unsolicitedActivity = false
	if reason == "" {
		reason = string(wire.StopReasonEndTurn)
	}
	a.log.Info("ACP v2 closing an agent-started turn after it went idle")
	batch.add(streams.AgentEvent{
		Type: streams.EventTypeComplete, SessionID: string(a.session),
		Data: map[string]any{
			"stop_reason":                         reason,
			streams.AgentEventDataSynthetic:       true,
			streams.AgentEventDataSyntheticReason: streams.SyntheticReasonAsyncTurnIdle,
		},
	})
}

// foregroundToolRunning reports a tool call (a child's launch included) that
// has not reached a terminal status. Background work outlives a turn by design.
func (p *projection) foregroundToolRunning() bool {
	for _, tool := range p.tools {
		if status, _ := tool.Status.Get(); status == "pending" || status == "in_progress" {
			return true
		}
	}
	return false
}
