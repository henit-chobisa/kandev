package voicecall

import (
	"context"
	"errors"
	"time"
)

var (
	errNoCall  = errors.New("no voice call on this session")
	errNotLive = errors.New("the call cannot take input yet")
	errEmpty   = errors.New("nothing to type into the call")
)

// on runs f on the session's call.
func (s *Service) on(ctx context.Context, sessionID string, f func(*call)) error {
	c := s.callFor(sessionID)
	if c == nil || !c.do(ctx, func() { f(c) }) {
		return errNoCall
	}
	return nil
}

// End hangs up. A turn that is running finishes first.
func (s *Service) End(ctx context.Context, sessionID string) error {
	return s.on(ctx, sessionID, func(c *call) {
		if c.rec.State == stateWaiting {
			c.rec.EndText = endTextCancelled
		}
		c.beginEnd()
	})
}

// CancelWait drops a call that has not started yet.
func (s *Service) CancelWait(ctx context.Context, sessionID string) error {
	return s.on(ctx, sessionID, func(c *call) {
		if c.rec.State == stateWaiting {
			c.rec.EndText = endTextCancelled
			c.finish()
		}
	})
}

// Mute turns the microphone off or on.
func (s *Service) Mute(ctx context.Context, sessionID string, muted bool) error {
	return s.on(ctx, sessionID, func(c *call) {
		if c.rec.State == stateLive && c.rec.Muted != muted {
			c.write(keyMute)
			c.rec.Muted, c.dirty = muted, true
			c.flush(true)
		}
	})
}

// Answer resolves a permission request. A request already resolved stays so.
func (s *Service) Answer(ctx context.Context, sessionID, requestID, behavior string) error {
	message := ""
	if behavior != behaviorAllow {
		behavior, message = behaviorDeny, denyByOwner
	}
	return s.on(ctx, sessionID, func(c *call) { c.resolveApproval(requestID, behavior, message) })
}

// IsOnCall reports whether a call holds the session's agent.
func (s *Service) IsOnCall(sessionID string) bool {
	c := s.callFor(sessionID)
	return c != nil && c.holding.Load()
}

// CallID returns the id of the session's running call, or "".
func (s *Service) CallID(sessionID string) string {
	if c := s.callFor(sessionID); c != nil && c.holding.Load() {
		return c.id
	}
	return ""
}

// HasWaitingCall reports a call that waits for the agent's step to finish.
func (s *Service) HasWaitingCall(sessionID string) bool {
	c := s.callFor(sessionID)
	return c != nil && c.waiting.Load()
}

// StartWaitingCall connects a waiting call now that the agent is idle.
func (s *Service) StartWaitingCall(sessionID string) {
	c := s.callFor(sessionID)
	if c == nil || !c.waiting.CompareAndSwap(true, false) {
		return
	}
	c.holding.Store(true)
	go c.do(context.Background(), func() {
		if c.rec.State != stateWaiting {
			return
		}
		// The step may have changed the launch: build it again.
		launch, err := s.prepare(context.Background(), c.sessionID)
		if err != nil {
			c.refuseWaiting(err)
			return
		}
		c.launch = launch
		c.connect()
	})
}

// refuseWaiting ends a waiting call that can no longer start. The session is
// still marked as working, so it is handed back to the orchestrator.
func (c *call) refuseWaiting(err error) {
	c.svc.logError("waiting voice call could not start", c.sessionID, err)
	problem, text := problemFailed, endTextNoConnect
	var refusal *StartError
	if errors.As(err, &refusal) {
		text = refusal.Text
		if refusal.Code == CodeSignIn {
			problem = problemSignIn
		}
	}
	c.rec.Problem, c.rec.ProblemText = problem, text
	c.finish()
	c.svc.handBack(c)
}

// CancelWaitingCall drops the session's waiting call, saying why.
func (s *Service) CancelWaitingCall(ctx context.Context, sessionID, reason string) {
	if !s.HasWaitingCall(sessionID) {
		return
	}
	_ = s.on(ctx, sessionID, func(c *call) {
		if c.rec.State == stateWaiting {
			c.rec.EndText = "Call cancelled: " + reason
			c.finish()
		}
	})
}

// EndIfActive ends the session's call because its agent is about to change. It
// does not wait for a running turn. With restoreAgent the parked agent is
// started again first; otherwise the caller replaces or stops it.
func (s *Service) EndIfActive(ctx context.Context, sessionID, reason string, restoreAgent bool) error {
	c := s.callFor(sessionID)
	// A call still being admitted has nothing to end; resuming a suspended
	// agent for it passes through a door.
	if c == nil || !c.started.Load() {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, s.timings.abort)
	defer cancel()
	c.do(ctx, func() { c.abort(reason, restoreAgent) })
	select {
	case <-c.done:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (c *call) abort(reason string, restoreAgent bool) {
	c.restore = restoreAgent && c.parked
	switch {
	case reason == endTextRestarted:
		c.rec.EndText = reason
	case c.rec.State == stateWaiting:
		c.rec.EndText = "Call cancelled: " + reason
	default:
		c.rec.EndText = "Call ended: " + reason
	}
	// The turn was cut short, so it completes no workflow step.
	c.svc.forgetTurn(c.sessionID)
	c.rec.TurnRunning, c.dirty = false, true
	if c.rec.State == stateFinishing {
		c.exitClaude()
		return
	}
	c.beginEnd()
}

// Cancel is the session's Stop button while on a call: it ends a connecting
// call and interrupts a running turn.
func (s *Service) Cancel(ctx context.Context, sessionID string) error {
	return s.on(ctx, sessionID, func(c *call) {
		switch {
		case c.rec.State == stateConnecting:
			c.rec.EndText = endTextCancelled
			c.beginEnd()
		case c.rec.TurnRunning:
			c.write(keyInterrupt)
			c.svc.forgetTurn(c.sessionID)
			c.cancelBy = time.Now().Add(c.svc.timings.interrupt)
		}
	})
}

// Tell types a line into the task's call as soon as Claude can listen. A call
// whose Claude has not started yet learns it from its system prompt instead.
func (s *Service) Tell(ctx context.Context, taskID, sessionID, text string) error {
	return s.on(ctx, sessionID, func(c *call) {
		if c.taskID == taskID && c.processID != "" {
			c.news = cleanInput(text)
		}
	})
}

// TypeIntoCall sends a typed message to the hidden Claude.
func (s *Service) TypeIntoCall(ctx context.Context, sessionID, text string) error {
	cleaned := cleanInput(text)
	if cleaned == "" {
		return errEmpty
	}
	result := errNotLive
	err := s.on(ctx, sessionID, func(c *call) {
		if c.rec.State != stateLive || c.rec.TurnRunning {
			return
		}
		c.turnStarted()
		c.typeText(cleaned)
		result = nil
	})
	if err != nil {
		return err
	}
	return result
}
