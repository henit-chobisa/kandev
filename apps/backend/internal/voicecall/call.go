package voicecall

import (
	"context"
	"os"
	"sync/atomic"
	"time"

	"github.com/kandev/kandev/internal/agent/runtime/lifecycle"
	"go.uber.org/zap"
)

const (
	keyMute      = "\x18m"
	keyHangUp    = "\x18h"
	keyInterrupt = "\x1b"
)

const (
	endTextCancelled    = "Call cancelled"
	endTextNoConnect    = "Couldn't connect the call"
	endTextClaudeClosed = "Claude closed unexpectedly"
	endTextClaudeAsks   = "Claude is asking something first. Open this folder in Claude Code once, answer it, then call again"
	endTextNoReopen     = "Couldn't reopen the session"
	endTextRestarted    = "Kandev closed during the call"
)

type timings struct {
	tick, publishEvery, connect, screenQuiet, exit, interrupt, approval, abort time.Duration
}

func defaultTimings() timings {
	return timings{
		tick:         150 * time.Millisecond,
		publishEvery: 250 * time.Millisecond,
		connect:      30 * time.Second,
		screenQuiet:  1500 * time.Millisecond,
		exit:         5 * time.Second,
		interrupt:    4 * time.Second,
		approval:     9*time.Minute + 30*time.Second,
		abort:        20 * time.Second,
	}
}

// call is one voice call. Its run loop owns every field below "owned"; other
// goroutines reach them only through do.
type call struct {
	svc       *Service
	id        string
	sessionID string
	taskID    string
	taskTitle string
	secret    string
	commands  chan func()
	done      chan struct{}
	holding   atomic.Bool
	started   atomic.Bool // the loop runs
	waiting   atomic.Bool

	// owned
	rec        record
	launch     *lifecycle.VoiceCallLaunch
	dir        string
	processID  string
	parked     bool
	restore    bool
	transcript *tail
	debug      *tail
	screen     screenState
	approvals  map[string]chan answer
	dirty      bool
	published  time.Time
	deadline   time.Time // connect, then exit
	cancelBy   time.Time
	news       string // told to Claude once it can listen
	opening    bool   // the running turn is the call's own first message
}

type screenState struct {
	size     int
	since    time.Time
	answered int // the screen's size when the last startup question was answered
	moves    int
	typed    bool
}

func (c *call) run() {
	ticker := time.NewTicker(c.svc.timings.tick)
	defer ticker.Stop()
	defer close(c.done)
	for c.rec.State != stateEnded {
		select {
		case command := <-c.commands:
			command()
		case <-ticker.C:
			c.tick()
		}
		c.flush(false)
	}
}

// do runs f on the call's loop and reports whether the call was still there.
func (c *call) do(ctx context.Context, f func()) bool {
	finished := make(chan struct{})
	command := func() {
		defer close(finished)
		f()
	}
	select {
	case c.commands <- command:
	case <-c.done:
		return false
	case <-ctx.Done():
		return false
	}
	select {
	case <-finished:
		return true
	case <-ctx.Done():
		return false
	}
}

func (c *call) tick() {
	switch c.rec.State {
	case stateConnecting:
		c.tickConnecting()
	case stateLive, stateFinishing:
		c.tickLive()
	case stateEnding:
		if !c.svc.terminal().IsProcessRunning(c.processID) || time.Now().After(c.deadline) {
			c.finish()
		}
	}
}

func (c *call) setState(state string) {
	c.rec.State = state
	c.dirty = true
	c.flush(true)
}

// flush stores the record, at most once per publish interval unless forced.
func (c *call) flush(force bool) {
	if !c.dirty || (!force && time.Since(c.published) < c.svc.timings.publishEvery) {
		return
	}
	c.dirty = false
	c.published = time.Now()
	if err := saveRecord(context.Background(), c.svc.deps.Messages, &c.rec); err != nil {
		c.svc.logger.Warn("failed to store voice call", zap.String("session_id", c.sessionID), zap.Error(err))
	}
}

// fail ends the call with a problem. The first problem stands.
func (c *call) fail(problem, text string) {
	if c.rec.Problem == "" && c.rec.State != stateEnding {
		c.rec.Problem, c.rec.ProblemText = problem, text
		c.dirty = true
	}
	c.beginEnd()
}

// beginEnd hangs up. Work that is running finishes first; Claude's own opening
// stops, because nobody is left to hear it.
func (c *call) beginEnd() {
	switch c.rec.State {
	case stateWaiting:
		c.finish()
	case stateConnecting:
		c.exitClaude()
	case stateLive:
		c.write(keyHangUp)
		if c.opening && !c.rec.has(whoYou) {
			c.finish()
			return
		}
		if c.rec.TurnRunning && c.svc.terminal().IsProcessRunning(c.processID) {
			c.svc.sessionBusy(c)
			c.setState(stateFinishing)
			return
		}
		c.exitClaude()
	}
}

// exitClaude closes the hidden terminal; finish follows when it is gone.
func (c *call) exitClaude() {
	c.denyApprovals(denyCallEnded)
	if c.processID == "" {
		c.finish()
		return
	}
	c.svc.sessionBusy(c)
	c.rec.TurnRunning = false
	c.deadline = time.Now().Add(c.svc.timings.exit)
	c.setState(stateEnding)
	c.typeText("/exit")
}

// finish gives the session back to its agent and closes the record.
func (c *call) finish() {
	c.denyApprovals(denyCallEnded)
	c.stopClaude()
	wasWaiting := c.rec.State == stateWaiting
	reopened := c.parked && c.restore && c.unpark()
	now := time.Now().UTC()
	c.rec.EndedAt, c.rec.TurnRunning = &now, false
	c.holding.Store(false)
	c.waiting.Store(false)
	c.setState(stateEnded)
	c.svc.release(c)
	if c.dir != "" {
		if c.rec.Problem != "" {
			c.svc.keepDebugLog(c.dir, now)
		}
		if err := os.RemoveAll(c.dir); err != nil {
			c.svc.logger.Warn("failed to remove voice call folder", zap.Error(err))
		}
	}
	if reopened && !wasWaiting {
		c.svc.sessionIdle(c.sessionID)
	} else {
		c.svc.forgetTurn(c.sessionID)
	}
}

func (c *call) unpark() bool {
	if err := c.svc.deps.Agent.UnparkAfterVoiceCall(context.Background(), c.sessionID); err != nil {
		c.svc.logger.Error("failed to reopen session after voice call",
			zap.String("session_id", c.sessionID), zap.Error(err))
		c.rec.EndText = endTextNoReopen
		return false
	}
	return true
}

func (c *call) stopClaude() {
	if c.processID == "" || !c.svc.terminal().IsProcessRunning(c.processID) {
		return
	}
	if err := c.svc.terminal().Stop(context.Background(), c.processID); err != nil {
		c.svc.logger.Warn("failed to stop the voice call's Claude", zap.Error(err))
	}
}
