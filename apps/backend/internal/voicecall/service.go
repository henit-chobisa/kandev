package voicecall

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/kandev/kandev/internal/agent/agents"
	"github.com/kandev/kandev/internal/agent/runtime/lifecycle"
	"github.com/kandev/kandev/internal/agentctl/server/process"
	"github.com/kandev/kandev/internal/common/logger"
	"go.uber.org/zap"
)

// Agent is the lifecycle of the session's own agent.
type Agent interface {
	PrepareVoiceCall(ctx context.Context, sessionID string, callArgs []string) (*lifecycle.VoiceCallLaunch, error)
	ParkForVoiceCall(ctx context.Context, sessionID string) error
	UnparkAfterVoiceCall(ctx context.Context, sessionID string) error
	MarkVoiceCallBusy(sessionID string) error
	MarkVoiceCallIdle(sessionID string) error
}

// Terminal runs the hidden Claude.
type Terminal interface {
	Start(ctx context.Context, req process.InteractiveStartRequest) (*process.InteractiveProcessInfo, error)
	WriteStdin(processID string, data string) error
	Stop(ctx context.Context, processID string) error
	IsProcessRunning(processID string) bool
	GetBuffer(processID string) ([]process.ProcessOutputChunk, bool)
}

// Facts is what a call needs to know about a session.
type Facts struct {
	TaskID    string
	TaskTitle string
	// Supported is false for sessions that are not a plain Claude chat.
	Supported  bool
	Started    bool
	Idle       bool
	Working    bool
	HasOpenAsk bool
}

// Sessions is the orchestrator's side of a call.
type Sessions interface {
	// AuthorizeVoiceCall rejects a caller who may not prompt the session.
	AuthorizeVoiceCall(ctx context.Context, sessionID string) error
	VoiceCallFacts(ctx context.Context, sessionID string) (Facts, error)
	// EnsureVoiceCallAgent resumes a suspended agent.
	EnsureVoiceCallAgent(ctx context.Context, sessionID string) error
	// MarkVoiceCallSessionBusy shows the session as working, which queues
	// what is typed meanwhile.
	MarkVoiceCallSessionBusy(ctx context.Context, taskID, sessionID string)
}

// Deps are what the service drives.
type Deps struct {
	Agent    Agent
	Sessions Sessions
	Messages Messages
	Terminal func() Terminal
	// HookURL is the loopback address of the permission hook.
	HookURL string
	// DataDir holds each running call's settings and debug log.
	DataDir string
	// SystemPrompt returns what the hidden Claude is told besides its own
	// instructions. Optional.
	SystemPrompt func(taskID string) string
	// Opening returns the message that starts the talk once the call is up.
	// It holds what Claude should know at that moment. Optional.
	Opening func(ctx context.Context, taskID string) (string, error)
}

// StartError is why a call did not start, in words for the owner.
type StartError struct {
	Code        string
	Text        string
	OtherTaskID string
}

func (e *StartError) Error() string { return e.Code + ": " + e.Text }

// The codes of a StartError.
const (
	CodeNotIdle     = "not_idle"
	CodeSignIn      = "signin"
	CodeBusy        = "busy_elsewhere"
	CodeNotHere     = "not_here"
	CodeUnsupported = "unsupported"
)

const (
	textOnlyThisMac   = "Calls work only in Kandev on this Mac"
	textLocalTask     = "Calls work only for tasks running on this Mac"
	textStartFirst    = "Start the task first"
	textAnswerFirst   = "Answer Claude's question first"
	textWaitForAgent  = "Claude is busy. Try again in a moment"
	textUnsupported   = "Calls work only with Claude chat sessions"
	textSignIn        = "Calls use your own Claude sign-in on this Mac, and you’re not signed in."
	textOnAnotherCall = "You're on a call in %s"
)

// settleWindow bounds how long a settle-only idle mark stays valid.
const settleWindow = 30 * time.Second

// Service runs the backend's one voice call.
type Service struct {
	deps        Deps
	logger      *logger.Logger
	timings     timings
	passthrough agents.PassthroughConfig

	mu         sync.Mutex
	active     *call
	unsettled  map[string]bool      // sessions with an agent turn not yet settled
	settleOnly map[string]time.Time // idle marks that end no turn

	notices chan func()
	stop    chan struct{}
}

// NewService builds the service and starts its notifier.
func NewService(deps Deps, log *logger.Logger) *Service {
	s := &Service{
		deps:        deps,
		logger:      log,
		timings:     defaultTimings(),
		passthrough: agents.NewClaudeACP().PassthroughConfig(),
		unsettled:   map[string]bool{},
		settleOnly:  map[string]time.Time{},
		notices:     make(chan func(), 256),
		stop:        make(chan struct{}),
	}
	go s.runNotices()
	return s
}

// Close stops the notifier.
func (s *Service) Close() { close(s.stop) }

// runNotices publishes in order, off the call's loop: subscribers may be
// holding a session's guard while they wait for that loop.
func (s *Service) runNotices() {
	for {
		select {
		case notice := <-s.notices:
			notice()
		case <-s.stop:
			return
		}
	}
}

func (s *Service) notify(notice func()) {
	select {
	case s.notices <- notice:
	case <-s.stop:
	}
}

func (s *Service) sessionBusy(c *call) {
	sessionID, taskID := c.sessionID, c.taskID
	s.notify(func() {
		if err := s.deps.Agent.MarkVoiceCallBusy(sessionID); err != nil {
			s.logError("failed to mark the call busy", sessionID, err)
		}
		s.deps.Sessions.MarkVoiceCallSessionBusy(context.Background(), taskID, sessionID)
	})
}

func (s *Service) sessionIdle(sessionID string) {
	s.mu.Lock()
	if !s.unsettled[sessionID] {
		s.settleOnly[sessionID] = time.Now()
	}
	delete(s.unsettled, sessionID)
	s.mu.Unlock()
	s.notify(func() {
		if err := s.deps.Agent.MarkVoiceCallIdle(sessionID); err != nil {
			s.logError("failed to mark the call idle", sessionID, err)
		}
	})
}

// handBack returns a session the orchestrator still shows as working, though
// its agent is idle.
func (s *Service) handBack(c *call) {
	s.sessionBusy(c)
	s.sessionIdle(c.sessionID)
}

func (s *Service) forgetTurn(sessionID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.unsettled, sessionID)
}

func (s *Service) markUnsettled(sessionID string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.unsettled[sessionID] = true
	delete(s.settleOnly, sessionID)
}

// TakeSettleOnly reports, once, that the last idle mark ended no agent turn, so
// no workflow action follows from it.
func (s *Service) TakeSettleOnly(sessionID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	marked, ok := s.settleOnly[sessionID]
	delete(s.settleOnly, sessionID)
	return ok && time.Since(marked) < settleWindow
}

func (s *Service) logError(message, sessionID string, err error) {
	s.logger.Warn(message, zap.String("session_id", sessionID), zap.Error(err))
}

func (s *Service) terminal() Terminal { return s.deps.Terminal() }

func (s *Service) hookURL() string { return s.deps.HookURL }

func (s *Service) callsDir() string { return filepath.Join(s.deps.DataDir, "voice-calls") }

func (s *Service) release(c *call) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.active == c {
		s.active = nil
	}
}

func (s *Service) current() *call {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.active
}

// callFor returns the session's call, or nil.
func (s *Service) callFor(sessionID string) *call {
	if c := s.current(); c != nil && c.sessionID == sessionID {
		return c
	}
	return nil
}

func newSecret() (string, error) {
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return "", fmt.Errorf("create call secret: %w", err)
	}
	return hex.EncodeToString(secret), nil
}

// Start begins a call on the session, or queues it behind a working agent. It
// returns the running call's id when the session already has one.
func (s *Service) Start(ctx context.Context, sessionID string, local bool) (string, error) {
	if !local {
		return "", &StartError{Code: CodeNotHere, Text: textOnlyThisMac}
	}
	facts, err := s.deps.Sessions.VoiceCallFacts(ctx, sessionID)
	if err != nil {
		return "", fmt.Errorf("read session for voice call: %w", err)
	}
	if refusal := refuse(facts); refusal != nil {
		return "", refusal
	}
	c, existing, err := s.reserve(sessionID, facts)
	if err != nil || existing != "" {
		return existing, err
	}
	if err := s.admit(ctx, c, facts); err != nil {
		s.release(c)
		return "", err
	}
	return c.id, nil
}

func refuse(facts Facts) error {
	switch {
	case !facts.Supported:
		return &StartError{Code: CodeUnsupported, Text: textUnsupported}
	case !facts.Started:
		return &StartError{Code: CodeNotIdle, Text: textStartFirst}
	case facts.HasOpenAsk:
		return &StartError{Code: CodeNotIdle, Text: textAnswerFirst}
	case !facts.Idle && !facts.Working:
		return &StartError{Code: CodeNotIdle, Text: textWaitForAgent}
	}
	return nil
}

// reserve takes the backend's one call slot.
func (s *Service) reserve(sessionID string, facts Facts) (*call, string, error) {
	secret, err := newSecret()
	if err != nil {
		return nil, "", err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if other := s.active; other != nil {
		if other.sessionID == sessionID {
			return nil, other.id, nil
		}
		return nil, "", &StartError{Code: CodeBusy, Text: fmt.Sprintf(textOnAnotherCall, other.taskTitle), OtherTaskID: other.taskID}
	}
	c := &call{
		svc: s, id: uuid.NewString(), sessionID: sessionID, taskID: facts.TaskID, taskTitle: facts.TaskTitle,
		secret: secret, commands: make(chan func()), done: make(chan struct{}),
		approvals: map[string]chan answer{},
	}
	c.rec = record{CallID: c.id, State: stateConnecting, StartedAt: time.Now().UTC(), Entries: []entry{}}
	s.active = c
	return c, "", nil
}

// admit checks everything that can refuse the call before the agent is touched,
// then starts the call's loop.
func (s *Service) admit(ctx context.Context, c *call, facts Facts) error {
	if facts.Idle {
		if err := s.deps.Sessions.EnsureVoiceCallAgent(ctx, c.sessionID); err != nil {
			return fmt.Errorf("resume the agent for voice call: %w", err)
		}
	}
	launch, err := s.prepare(ctx, c.sessionID)
	if err != nil {
		return err
	}
	c.launch = launch
	if facts.Working {
		c.rec.State = stateWaiting
		c.waiting.Store(true)
	} else {
		c.holding.Store(true)
	}
	if err := createRecord(ctx, s.deps.Messages, c.taskID, c.sessionID, &c.rec); err != nil {
		return err
	}
	c.started.Store(true)
	go c.run()
	if facts.Idle {
		go c.do(context.Background(), c.connect)
		return nil
	}
	// The step may have ended while the call was being admitted.
	if now, err := s.deps.Sessions.VoiceCallFacts(ctx, c.sessionID); err == nil && now.Idle {
		s.StartWaitingCall(c.sessionID)
	}
	return nil
}

func (s *Service) prepare(ctx context.Context, sessionID string) (*lifecycle.VoiceCallLaunch, error) {
	launch, err := s.deps.Agent.PrepareVoiceCall(ctx, sessionID, nil)
	switch {
	case errors.Is(err, lifecycle.ErrVoiceCallRemote):
		return nil, &StartError{Code: CodeNotHere, Text: textLocalTask}
	case errors.Is(err, lifecycle.ErrVoiceCallNotStarted):
		return nil, &StartError{Code: CodeNotIdle, Text: textStartFirst}
	case errors.Is(err, lifecycle.ErrVoiceCallUnavailable):
		return nil, &StartError{Code: CodeUnsupported, Text: textUnsupported}
	case err != nil:
		return nil, fmt.Errorf("prepare voice call: %w", err)
	}
	if _, ok := findTranscript(claudeConfigDir(launch), launch.ResumeID); !ok {
		return nil, &StartError{Code: CodeNotIdle, Text: textStartFirst}
	}
	if err := checkSignIn(ctx, launch); err != nil {
		s.logError("voice call refused: not signed in", sessionID, err)
		return nil, &StartError{Code: CodeSignIn, Text: textSignIn}
	}
	return launch, nil
}
