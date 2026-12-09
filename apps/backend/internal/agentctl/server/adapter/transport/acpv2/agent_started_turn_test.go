package acpv2

import (
	"testing"
	"time"

	"github.com/kandev/kandev/internal/agentctl/types/streams"
	"github.com/stretchr/testify/require"
)

const asyncTestDebounce = 20 * time.Millisecond

// expectQuiet proves no complete was emitted: after a settle pause, a marker
// chunk is the next event.
func (f *wireFixture) expectQuiet(marker string) {
	f.t.Helper()
	time.Sleep(5 * asyncTestDebounce)
	f.chunk(fixtureSession, marker, marker)
	next := f.nextEvent()
	require.Equal(f.t, streams.EventTypeMessageChunk, next.Type, "want no complete before %s: %v", marker, next.Data)
	require.Equal(f.t, entityID(fixtureSession, marker), next.ProtocolMessageID)
}

func (f *wireFixture) expectAsyncComplete() {
	f.t.Helper()
	next := f.nextEvent()
	require.Equal(f.t, streams.EventTypeComplete, next.Type, "next event %q (%q)", next.Type, next.Text)
	require.True(f.t, streams.IsSyntheticAsyncTurnIdle(next.Data), "data = %v", next.Data)
	require.Zero(f.t, next.PromptGeneration)
}

// Stuck-turn repro (task 65bbec92, 2026-12-09): a subagent hand-back makes
// Claude start a turn on its own. No prompt is open (a.turn == nil), so the
// running -> idle state pair is the only end-of-turn evidence. The adapter must
// turn it into one terminal event, or the backend's delivery turn stays open.
func TestWireAgentStartedTurnEmitsTerminalOnIdle(t *testing.T) {
	tests := []struct {
		name string
		run  func(f *wireFixture)
	}{
		{"idle after a self-started turn completes it", func(f *wireFixture) {
			f.state("running", "")
			f.chunk(fixtureSession, "self-started", "Spec step done.")
			f.event(streams.EventTypeMessageChunk)
			f.state("idle", "end_turn")
			f.expectAsyncComplete()
		}},
		{"idle twice gives exactly one complete", func(f *wireFixture) {
			f.state("running", "")
			f.state("idle", "end_turn")
			f.state("idle", "end_turn")
			f.expectAsyncComplete()
			f.expectQuiet("after-second-idle")
		}},
		{"running again inside the debounce cancels it", func(f *wireFixture) {
			f.adapter.asyncIdleDebounce = 10 * asyncTestDebounce
			f.state("running", "")
			f.state("idle", "end_turn")
			f.state("running", "")
			time.Sleep(15 * asyncTestDebounce)
			f.expectQuiet("still-running")
			f.state("idle", "end_turn")
			f.expectAsyncComplete()
		}},
		{"a running tool holds the complete until it ends", func(f *wireFixture) {
			f.state("running", "")
			f.update(fixtureSession, map[string]any{
				"sessionUpdate": "tool_call_update", "toolCallId": "slow", "title": "Slow", "status": "in_progress",
			})
			f.event(streams.EventTypeToolCall)
			f.state("idle", "end_turn")
			f.expectQuiet("tool-running")
			f.update(fixtureSession, map[string]any{
				"sessionUpdate": "tool_call_update", "toolCallId": "slow", "status": "completed",
			})
			f.event(streams.EventTypeToolUpdate)
			f.expectAsyncComplete()
		}},
		{"a prompt taking over drops the pending idle", func(f *wireFixture) {
			f.adapter.asyncIdleDebounce = 10 * asyncTestDebounce
			f.state("running", "")
			f.state("idle", "end_turn")
			f.chunk(fixtureSession, "seen", "idle seen")
			f.event(streams.EventTypeMessageChunk)
			done, request := f.prompt()
			f.reply(request, map[string]any{"messageId": "user-message"})
			f.state("running", "")
			f.state("idle", "end_turn")
			require.EqualValues(f.t, 27, f.event(streams.EventTypeComplete).PromptGeneration)
			require.NoError(f.t, f.wait(done))
			time.Sleep(15 * asyncTestDebounce)
			f.expectQuiet("after-prompt")
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			fixture := newWireFixture(t)
			fixture.adapter.asyncIdleDebounce = asyncTestDebounce
			fixture.initialize()
			fixture.newSession(fixtureSession)
			tt.run(fixture)
		})
	}
}
