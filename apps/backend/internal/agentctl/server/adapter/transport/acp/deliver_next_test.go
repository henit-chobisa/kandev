package acp

import (
	"context"
	"encoding/json"
	"io"
	"sync"
	"testing"
	"time"

	sdk "github.com/coder/acp-go-sdk"
)

// deliverNextFake is the forked bridge: it answers `_kandev/deliver_next` with a
// scripted reply and records the call. Its first session/prompt stays open, as
// a running turn does.
type deliverNextFake struct {
	handoffFakeAgent
	mu      sync.Mutex
	reply   any
	calls   []json.RawMessage
	failure error
}

func (f *deliverNextFake) HandleExtensionMethod(_ context.Context, method string, params json.RawMessage) (any, error) {
	if method != deliverNextMethod {
		return nil, sdk.NewMethodNotFound(method)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, params)
	return f.reply, f.failure
}

func (f *deliverNextFake) callCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.calls)
}

func setupDeliverNextFake(t *testing.T, advertised bool, reply any) (*Adapter, *deliverNextFake) {
	t.Helper()
	a := newTestAdapter()
	a.agentID = claudeAgentID
	a.normalizer = NewNormalizer(claudeAgentID)
	clientToAgentR, clientToAgentW := io.Pipe()
	agentToClientR, agentToClientW := io.Pipe()
	fake := &deliverNextFake{reply: reply}
	fake.handoffFakeAgent = handoffFakeAgent{
		entered:       make(chan handoffPromptCall, 4),
		replacementIn: make(chan struct{}),
		release:       make(chan struct{}),
	}
	if err := a.Connect(clientToAgentW, agentToClientR); err != nil {
		t.Fatalf("connect adapter: %v", err)
	}
	sdk.NewAgentSideConnection(fake, agentToClientW, clientToAgentR)
	t.Cleanup(func() {
		fake.releasePrompts()
		_ = a.Close()
		_ = clientToAgentW.Close()
		_ = agentToClientW.Close()
	})
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	if err := a.Initialize(ctx); err != nil {
		t.Fatalf("initialize: %v", err)
	}
	if _, err := a.NewSession(ctx, nil); err != nil {
		t.Fatalf("new session: %v", err)
	}
	a.mu.Lock()
	a.deliverNext = advertised
	a.mu.Unlock()
	return a, fake
}

func startRunningTurn(t *testing.T, a *Adapter, fake *deliverNextFake) chan error {
	t.Helper()
	done := make(chan error, 1)
	go func() { done <- a.Prompt(context.Background(), "long running work", nil, 91) }()
	awaitPromptCall(t, &fake.handoffFakeAgent, "the running turn")
	return done
}

// A person message to a busy session whose bridge advertised the extension goes
// through `_kandev/deliver_next`: no second session/prompt reaches the bridge and
// the running turn is not cut.
func TestSteerUsesDeliverNextWhenAdvertised(t *testing.T) {
	a, fake := setupDeliverNextFake(t, true, map[string]any{"delivered": "mid-turn"})
	turn := startRunningTurn(t, a, fake)

	if err := a.PromptSteer(context.Background(), "also check the logs", nil, 91); err != nil {
		t.Fatalf("steer: %v", err)
	}
	if got := fake.callCount(); got != 1 {
		t.Fatalf("deliver_next calls = %d, want 1", got)
	}
	var params struct {
		SessionID string `json:"sessionId"`
		Prompt    []struct {
			Text string `json:"text"`
		} `json:"prompt"`
	}
	if err := json.Unmarshal(fake.calls[0], &params); err != nil {
		t.Fatalf("decode params: %v", err)
	}
	if params.SessionID != "session-handoff" || len(params.Prompt) == 0 || params.Prompt[0].Text != "also check the logs" {
		t.Fatalf("deliver_next params = %+v", params)
	}
	select {
	case call := <-fake.entered:
		t.Fatalf("a second session/prompt reached the bridge: %+v", call)
	case <-time.After(300 * time.Millisecond):
	}
	select {
	case err := <-turn:
		t.Fatalf("running turn ended early: %v", err)
	default:
	}
}

// Without the advertisement the steer takes the existing prompt-handoff path and
// never calls the extension.
func TestSteerWithoutDeliverNextUsesPromptHandoff(t *testing.T) {
	a, fake := setupDeliverNextFake(t, false, map[string]any{"delivered": "mid-turn"})
	startRunningTurn(t, a, fake)

	go func() { _ = a.PromptSteer(context.Background(), "change of plan", nil, 92) }()
	call := awaitPromptCall(t, &fake.handoffFakeAgent, "the handoff steer")
	if call.number != 2 || call.text != "change of plan" {
		t.Fatalf("steer provider prompt = %+v", call)
	}
	if got := fake.callCount(); got != 0 {
		t.Fatalf("deliver_next calls = %d, want 0", got)
	}
}

// An idle reply, or an error, falls back to a normal prompt carrying the text.
func TestSteerFallsBackWhenDeliverNextIdleOrFails(t *testing.T) {
	for name, tc := range map[string]struct {
		reply   any
		failure error
	}{
		"idle":  {reply: map[string]any{"delivered": false, "reason": "idle"}},
		"error": {failure: sdk.NewInternalError(map[string]any{"error": "boom"})},
	} {
		t.Run(name, func(t *testing.T) {
			a, fake := setupDeliverNextFake(t, true, tc.reply)
			fake.failure = tc.failure
			startRunningTurn(t, a, fake)

			go func() { _ = a.PromptSteer(context.Background(), "after all", nil, 93) }()
			call := awaitPromptCall(t, &fake.handoffFakeAgent, "the fallback prompt")
			if call.text != "after all" {
				t.Fatalf("fallback prompt = %+v", call)
			}
			if got := fake.callCount(); got != 1 {
				t.Fatalf("deliver_next calls = %d, want 1", got)
			}
		})
	}
}

func TestAgentAdvertisesDeliverNext(t *testing.T) {
	cases := map[string]struct {
		meta map[string]any
		want bool
	}{
		"advertised":   {map[string]any{"kandev": map[string]any{"deliverNext": true}}, true},
		"false":        {map[string]any{"kandev": map[string]any{"deliverNext": false}}, false},
		"no namespace": {map[string]any{"steering": map[string]any{"supported": true}}, false},
		"not a bool":   {map[string]any{"kandev": map[string]any{"deliverNext": "yes"}}, false},
		"nil":          {nil, false},
	}
	for name, tc := range cases {
		if got := agentAdvertisesDeliverNext(tc.meta); got != tc.want {
			t.Errorf("%s: got %v, want %v", name, got, tc.want)
		}
	}
}
