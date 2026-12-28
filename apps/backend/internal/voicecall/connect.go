package voicecall

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/kandev/kandev/internal/agent/agents"
	"github.com/kandev/kandev/internal/agentctl/server/process"
)

const (
	terminalCols = 140
	terminalRows = 45
)

// connect parks the agent and starts the hidden Claude. It runs on the call's
// loop, which then watches it come up.
func (c *call) connect() {
	waited := c.rec.State == stateWaiting
	c.waiting.Store(false)
	c.holding.Store(true)
	c.deadline = time.Now().Add(c.svc.timings.connect)
	c.setState(stateConnecting)
	if err := c.svc.deps.Agent.ParkForVoiceCall(context.Background(), c.sessionID); err != nil {
		c.svc.logError("failed to park the agent for a voice call", c.sessionID, err)
		c.fail(problemFailed, endTextNoConnect)
		if waited {
			c.svc.handBack(c)
		}
		return
	}
	c.parked, c.restore = true, true
	// Only now: parking needs an idle agent.
	c.svc.sessionBusy(c)
	if err := c.startClaude(context.Background()); err != nil {
		c.svc.logError("failed to start Claude for a voice call", c.sessionID, err)
		c.fail(problemFailed, endTextNoConnect)
	}
}

func (c *call) startClaude(ctx context.Context) error {
	transcriptPath, ok := findTranscript(claudeConfigDir(c.launch), c.launch.ResumeID)
	if !ok {
		return errors.New("the conversation's transcript is gone")
	}
	if err := os.MkdirAll(c.svc.callsDir(), 0o700); err != nil {
		return fmt.Errorf("create voice call folder: %w", err)
	}
	dir, err := os.MkdirTemp(c.svc.callsDir(), "call-")
	if err != nil {
		return fmt.Errorf("create voice call folder: %w", err)
	}
	c.dir = dir
	settings, err := writeSettings(dir, c.launch.ProfileSettings, c.svc.hookURL(), c.secret)
	if err != nil {
		return err
	}
	debugPath := filepath.Join(dir, "debug.log")
	c.debug = &tail{path: debugPath}
	c.transcript = tailFromEnd(transcriptPath)
	command := append(append([]string{}, c.launch.Argv...), "--debug-file", debugPath, "--settings", settings)
	if c.svc.deps.SystemPrompt != nil {
		if prompt := c.svc.deps.SystemPrompt(c.taskID); prompt != "" {
			command = append(command, "--append-system-prompt", prompt)
		}
	}
	info, err := c.svc.terminal().Start(ctx, process.InteractiveStartRequest{
		ProcessID:            c.launch.ProcessSessionID,
		SessionID:            c.launch.ProcessSessionID,
		OwnProcessGroup:      true,
		Command:              command,
		LogCommand:           []string{c.launch.Argv[0], "(voice call)"},
		WorkingDir:           conversationCwd(transcriptPath, c.launch.Cwd),
		Env:                  c.launch.Env,
		StripEnv:             c.launch.StripEnv,
		ImmediateStart:       true,
		DefaultCols:          terminalCols,
		DefaultRows:          terminalRows,
		DisableTurnDetection: true,
	})
	if err != nil {
		return fmt.Errorf("start the hidden Claude: %w", err)
	}
	c.processID = info.ID
	return nil
}

func (c *call) tickConnecting() {
	if time.Now().After(c.deadline) {
		c.fail(problemFailed, endTextNoConnect)
		return
	}
	if c.screen.typed {
		c.tickLive()
		return
	}
	if !c.svc.terminal().IsProcessRunning(c.processID) {
		c.fail(problemFailed, endTextClaudeClosed)
		return
	}
	c.awaitPrompt()
}

// awaitPrompt types the call command once the screen has stopped changing.
func (c *call) awaitPrompt() {
	chunks, ok := c.svc.terminal().GetBuffer(c.processID)
	if !ok {
		return
	}
	var screen strings.Builder
	for _, chunk := range chunks {
		screen.WriteString(chunk.Data)
	}
	if size := screen.Len(); size != c.screen.size || size == 0 {
		c.screen.size, c.screen.since = size, time.Now()
		return
	}
	if time.Since(c.screen.since) < c.svc.timings.screenQuiet {
		return
	}
	switch readStartupQuestion(screen.String()[c.screen.answered:]) {
	case questionLoading:
		return
	case questionPicked:
		c.write("\r")
		c.screen.answered, c.screen.moves, c.screen.since = screen.Len(), 0, time.Now()
		return
	case questionMove:
		if c.screen.moves++; c.screen.moves > maxQuestionMoves {
			c.fail(problemFailed, endTextClaudeAsks)
			return
		}
		c.write("\x1b[B")
		c.screen.since = time.Now()
		return
	case questionUnknown:
		c.fail(problemFailed, endTextClaudeAsks)
		return
	case questionNone:
	}
	c.screen.typed = true
	c.typeText("/voice call")
}

func (c *call) write(data string) {
	if c.processID == "" {
		return
	}
	if err := c.svc.terminal().WriteStdin(c.processID, data); err != nil {
		c.svc.logError("failed to write to the voice call's Claude", c.sessionID, err)
	}
}

// typeText types a message and submits it, as Kandev's CLI passthrough does.
func (c *call) typeText(text string) {
	cfg := c.svc.passthrough
	for _, chunk := range agents.PlanPassthroughStdinChunks(text, cfg) {
		time.Sleep(chunk.DelayBefore)
		c.write(chunk.Data)
	}
}
