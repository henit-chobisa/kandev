package voicecall

import (
	"context"
	"strings"
	"time"

	"go.uber.org/zap"
)

const openingWindow = 3 * time.Second

// tickLive applies what Claude wrote since the last tick.
func (c *call) tickLive() {
	running := c.svc.terminal().IsProcessRunning(c.processID)
	c.readTranscript()
	c.readDebugLog()
	if c.rec.State == stateEnding || c.rec.State == stateEnded {
		return
	}
	if !running {
		c.fail(problemFailed, endTextClaudeClosed)
		return
	}
	if !c.cancelBy.IsZero() && time.Now().After(c.cancelBy) {
		c.turnEnded()
	}
	if c.news != "" && c.rec.State == stateLive && !c.rec.TurnRunning {
		news := c.news
		c.news = ""
		c.turnStarted()
		c.typeText(news)
	}
}

func (c *call) readTranscript() {
	lines, err := c.transcript.lines()
	if err != nil {
		c.svc.logger.Warn("failed to read the voice call transcript", zap.Error(err))
		return
	}
	for _, line := range lines {
		for _, event := range parseTranscriptRow(line) {
			c.apply(event)
		}
	}
}

func (c *call) apply(event rowEvent) {
	switch event.kind {
	case rowTurnStarted:
		c.turnStarted()
	case rowTurnEnded:
		c.turnEnded()
	case rowStdout:
		c.applyStdout(event.text)
	case rowLine:
		if event.who == whoTool && c.hasApproval(event.text) {
			return
		}
		c.rec.add(event.who, event.text)
		c.dirty = true
	}
}

func (c *call) hasApproval(text string) bool {
	for i := len(c.rec.Entries) - 1; i >= 0; i-- {
		switch e := c.rec.Entries[i]; e.Who {
		case whoYou, whoClaude:
			return false
		case whoApproval:
			return e.Text == text
		}
	}
	return false
}

func (c *call) applyStdout(text string) {
	switch {
	case strings.HasPrefix(text, textUnmuted):
		c.rec.Muted, c.dirty = false, true
	case strings.HasPrefix(text, textMuted):
		c.rec.Muted, c.dirty = true, true
	case strings.HasPrefix(text, textStarted):
	case classifyProblem(text) != "":
		c.problemFromClaude(classifyProblem(text), trimCallEnded(text))
	case strings.HasPrefix(text, textEndedByUser), text == textCallEnded:
		c.beginEnd()
	case strings.HasPrefix(text, textCallEnded):
		c.problemFromClaude(problemFailed, trimCallEnded(text))
	}
}

// problemFromClaude records Claude's own explanation, which outranks the
// generic one the debug log gave.
func (c *call) problemFromClaude(problem, text string) {
	if c.rec.State == stateEnding || c.rec.State == stateFinishing {
		if c.rec.Problem == problemDropped {
			c.rec.Problem, c.rec.ProblemText, c.dirty = problem, text, true
		}
		return
	}
	c.fail(problem, text)
}

func (c *call) readDebugLog() {
	lines, err := c.debug.lines()
	if err != nil {
		c.svc.logger.Warn("failed to read the voice call debug log", zap.Error(err))
		return
	}
	for _, line := range lines {
		welcomed, ended, leftByUs := parseDebugLine(string(line))
		switch {
		case welcomed && c.rec.State == stateConnecting:
			c.goLive()
		case ended && c.rec.State == stateConnecting:
			c.fail(problemFailed, endTextNoConnect)
		case ended && c.rec.State == stateLive && leftByUs:
			c.beginEnd()
		case ended && c.rec.State == stateLive:
			c.fail(problemDropped, "")
		}
	}
}

func (c *call) goLive() {
	c.rec.StartedAt = time.Now().UTC()
	c.setState(stateLive)
	if !c.rec.TurnRunning {
		c.svc.sessionIdle(c.sessionID)
		c.open()
	}
}

// open lets Claude speak first, knowing where the work stands. A call without
// an opening still works.
func (c *call) open() {
	if c.svc.deps.Opening == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), openingWindow)
	defer cancel()
	text, err := c.svc.deps.Opening(ctx, c.taskID)
	if err != nil {
		c.svc.logError("failed to brief the voice call", c.sessionID, err)
		return
	}
	text = cleanInput(text)
	if text == "" {
		return
	}
	c.opening = true
	c.turnStarted()
	c.typeText(text)
}

func (c *call) turnStarted() {
	c.cancelBy = time.Time{}
	if !c.opening {
		// The opening is no work of the agent, so no workflow step follows it.
		c.svc.markUnsettled(c.sessionID)
	}
	c.rec.TurnRunning, c.dirty = true, true
	c.svc.sessionBusy(c)
}

func (c *call) turnEnded() {
	c.cancelBy = time.Time{}
	if !c.rec.TurnRunning {
		return
	}
	c.rec.TurnRunning, c.dirty, c.opening = false, true, false
	switch c.rec.State {
	case stateLive:
		c.flush(true)
		c.svc.sessionIdle(c.sessionID)
	case stateFinishing:
		c.exitClaude()
	}
}
