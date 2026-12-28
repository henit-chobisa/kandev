package voicecall

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kandev/kandev/internal/agent/runtime/lifecycle"
	"github.com/kandev/kandev/internal/agentctl/server/process"
	"github.com/kandev/kandev/internal/common/logger"
	"github.com/kandev/kandev/internal/task/models"
	taskservice "github.com/kandev/kandev/internal/task/service"
	"github.com/stretchr/testify/require"
)

const (
	testSession = "session-1"
	testTask    = "task-1"
)

type fakeAgent struct {
	mu         sync.Mutex
	calls      []string
	launch     lifecycle.VoiceCallLaunch
	prepareErr error
	parkErr    error
	unparkErr  error
}

func (a *fakeAgent) note(call string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.calls = append(a.calls, call)
}

func (a *fakeAgent) count(call string) int {
	a.mu.Lock()
	defer a.mu.Unlock()
	n := 0
	for _, made := range a.calls {
		if made == call {
			n++
		}
	}
	return n
}

func (a *fakeAgent) PrepareVoiceCall(context.Context, string, []string) (*lifecycle.VoiceCallLaunch, error) {
	if a.prepareErr != nil {
		return nil, a.prepareErr
	}
	launch := a.launch
	return &launch, nil
}

func (a *fakeAgent) ParkForVoiceCall(context.Context, string) error {
	a.note("park")
	return a.parkErr
}

func (a *fakeAgent) UnparkAfterVoiceCall(context.Context, string) error {
	a.note("unpark")
	return a.unparkErr
}

func (a *fakeAgent) MarkVoiceCallBusy(string) error { a.note("busy"); return nil }
func (a *fakeAgent) MarkVoiceCallIdle(string) error { a.note("idle"); return nil }

type fakeSessions struct {
	mu    sync.Mutex
	facts Facts
}

func (f *fakeSessions) set(change func(*Facts)) {
	f.mu.Lock()
	defer f.mu.Unlock()
	change(&f.facts)
}

func (f *fakeSessions) AuthorizeVoiceCall(context.Context, string) error { return nil }
func (f *fakeSessions) EnsureVoiceCallAgent(context.Context, string) error {
	return nil
}
func (f *fakeSessions) MarkVoiceCallSessionBusy(context.Context, string, string) {}
func (f *fakeSessions) VoiceCallFacts(context.Context, string) (Facts, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.facts, nil
}

type fakeMessages struct {
	mu   sync.Mutex
	byID map[string]models.Message
}

func (f *fakeMessages) CreateMessageWithID(_ context.Context, id string, req *taskservice.CreateMessageRequest) (*models.Message, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	message := models.Message{ID: id, TaskSessionID: req.TaskSessionID, Type: models.MessageType(req.Type), Metadata: req.Metadata}
	f.byID[id] = message
	return &message, nil
}

func (f *fakeMessages) GetMessage(_ context.Context, id string) (*models.Message, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	message, ok := f.byID[id]
	if !ok {
		return nil, os.ErrNotExist
	}
	return &message, nil
}

func (f *fakeMessages) UpdateMessage(_ context.Context, message *models.Message) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.byID[message.ID] = *message
	return nil
}

func (f *fakeMessages) ListMessagesByTypeSince(context.Context, models.MessageType, time.Time) ([]*models.Message, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var all []*models.Message
	for _, message := range f.byID {
		all = append(all, &message)
	}
	return all, nil
}

func decodeRecord(t *testing.T, message models.Message) record {
	t.Helper()
	data, err := json.Marshal(message.Metadata[recordMetadataKey])
	require.NoError(t, err)
	var rec record
	require.NoError(t, json.Unmarshal(data, &rec))
	return rec
}

type harness struct {
	t         *testing.T
	service   *Service
	agent     *fakeAgent
	sessions  *fakeSessions
	messages  *fakeMessages
	runner    *process.InteractiveRunner
	configDir string
	dataDir   string
	callID    string
}

func newHarness(t *testing.T, env map[string]string) *harness {
	t.Helper()
	log, err := logger.NewLogger(logger.LoggingConfig{Level: "error", Format: "console", OutputPath: "stderr"})
	require.NoError(t, err)
	configDir, dataDir := t.TempDir(), t.TempDir()
	require.NoError(t, os.MkdirAll(filepath.Dir(fakeTranscript(configDir)), 0o700))
	appendLine(fakeTranscript(configDir), stdoutRow("Ended the call")) // history of an earlier call
	full := map[string]string{fakeEnv: "1", fakeAuthEnv: claudeAIAuth, configDirEnv: configDir}
	for key, value := range env {
		full[key] = value
	}
	h := &harness{
		t: t, configDir: configDir, dataDir: dataDir,
		agent: &fakeAgent{launch: lifecycle.VoiceCallLaunch{
			ProcessSessionID: "voicecall:" + testSession, ResumeID: fakeResumeID,
			Argv: []string{os.Args[0]}, Env: full, StripEnv: []string{"ANTHROPIC_API_KEY"}, Cwd: t.TempDir(),
		}},
		sessions: &fakeSessions{facts: Facts{TaskID: testTask, TaskTitle: "Fix login", Supported: true, Started: true, Idle: true}},
		messages: &fakeMessages{byID: map[string]models.Message{}},
		runner:   process.NewInteractiveRunner(nil, log, 1<<20),
	}
	h.service = NewService(Deps{
		Agent: h.agent, Sessions: h.sessions, Messages: h.messages,
		Terminal: func() Terminal { return h.runner },
		HookURL:  "http://127.0.0.1:1" + HookPath, DataDir: dataDir,
	}, log)
	h.service.timings = timings{
		tick: 20 * time.Millisecond, publishEvery: 20 * time.Millisecond, connect: 15 * time.Second,
		screenQuiet: 300 * time.Millisecond, exit: 5 * time.Second, interrupt: 2 * time.Second,
		approval: 20 * time.Second, abort: 10 * time.Second,
	}
	t.Cleanup(func() {
		_ = h.service.EndIfActive(context.Background(), testSession, "test over", false)
		h.service.Close()
	})
	return h
}

func (h *harness) start() {
	h.t.Helper()
	id, err := h.service.Start(context.Background(), testSession, true)
	require.NoError(h.t, err)
	h.callID = id
}

func (h *harness) record() record {
	h.t.Helper()
	message, err := h.messages.GetMessage(context.Background(), recordMessageID(h.callID))
	require.NoError(h.t, err)
	return decodeRecord(h.t, *message)
}

func (h *harness) eventually(what string, ok func(record) bool) record {
	h.t.Helper()
	var last record
	require.Eventuallyf(h.t, func() bool {
		last = h.record()
		return ok(last)
	}, 20*time.Second, 20*time.Millisecond, "never saw %s", what)
	return last
}

func (h *harness) waitState(state string) record {
	h.t.Helper()
	return h.eventually("state "+state, func(r record) bool { return r.State == state })
}

func (h *harness) startLive() {
	h.t.Helper()
	h.start()
	h.waitState(stateLive)
}

// row writes what the hidden Claude would add to the conversation.
func (h *harness) row(line string) { appendLine(fakeTranscript(h.configDir), line) }

func (h *harness) read(name string) string {
	data, _ := os.ReadFile(filepath.Join(h.configDir, name))
	return string(data)
}

func (h *harness) waitFile(name, want string) {
	h.t.Helper()
	require.Eventually(h.t, func() bool { return strings.Contains(h.read(name), want) },
		15*time.Second, 20*time.Millisecond, "%s never held %q", name, want)
}

func (h *harness) debugLog(line string) {
	h.t.Helper()
	matches, err := filepath.Glob(filepath.Join(h.dataDir, "voice-calls", "*", "debug.log"))
	require.NoError(h.t, err)
	require.Len(h.t, matches, 1)
	appendLine(matches[0], line)
}

// secret reads the hook secret the way the hidden Claude gets it.
func (h *harness) secret() string {
	h.t.Helper()
	matches, err := filepath.Glob(filepath.Join(h.dataDir, "voice-calls", "*", "settings.json"))
	require.NoError(h.t, err)
	require.Len(h.t, matches, 1)
	data, err := os.ReadFile(matches[0])
	require.NoError(h.t, err)
	_, after, found := strings.Cut(string(data), `"`+hookSecretHeader+`":"`)
	require.True(h.t, found)
	secret, _, _ := strings.Cut(after, `"`)
	return secret
}

type hookReply struct {
	status  int
	body    string
	allowed bool
}

// hook asks for a permission as the hidden Claude does.
func (h *harness) hook(secret, tool, command string) <-chan hookReply {
	body, err := json.Marshal(hookRequest{ToolName: tool, ToolInput: map[string]interface{}{"command": command}})
	require.NoError(h.t, err)
	request := httptest.NewRequest(http.MethodPost, HookPath, bytes.NewReader(body))
	request.Header.Set(hookSecretHeader, secret)
	replies := make(chan hookReply, 1)
	go func() {
		response := httptest.NewRecorder()
		h.service.ServeHTTP(response, request)
		text := response.Body.String()
		replies <- hookReply{status: response.Code, body: text, allowed: strings.Contains(text, `"behavior":"allow"`)}
	}()
	return replies
}

func await(t *testing.T, replies <-chan hookReply) hookReply {
	t.Helper()
	select {
	case reply := <-replies:
		return reply
	case <-time.After(15 * time.Second):
		t.Fatal("the hook was never answered")
		return hookReply{}
	}
}

func approvals(r record) []entry {
	return slices.DeleteFunc(slices.Clone(r.Entries), func(e entry) bool { return e.Who != whoApproval })
}

func (h *harness) waitApprovals(count int) []entry {
	h.t.Helper()
	return approvals(h.eventually("approvals", func(r record) bool { return len(approvals(r)) == count }))
}

func (h *harness) callDirs() []string {
	matches, err := filepath.Glob(filepath.Join(h.dataDir, "voice-calls", "*"))
	require.NoError(h.t, err)
	return matches
}
