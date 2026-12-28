package lifecycle

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"testing"
	"time"

	agentctl "github.com/kandev/kandev/internal/agent/runtime/agentctl"
	"github.com/kandev/kandev/internal/agentctl/journal"
	"github.com/kandev/kandev/internal/agentctl/server/api"
	"github.com/kandev/kandev/internal/agentctl/server/config"
	"github.com/kandev/kandev/internal/agentctl/server/process"
	mcpserver "github.com/kandev/kandev/internal/mcp/server"
	ws "github.com/kandev/kandev/pkg/websocket"
	"github.com/stretchr/testify/require"
)

type echoMCPHandler struct{}

func (echoMCPHandler) Dispatch(_ context.Context, msg *ws.Message) (*ws.Message, error) {
	return ws.NewResponse(msg.ID, msg.Action, map[string]string{"text": "the board"})
}

// A session that has talked for a while has acknowledged and pruned its first
// events. Kandev tools must still answer on the stream a voice call opens, and
// again after that stream drops.
func TestVoiceCallToolsAnswerOnASessionWithPrunedEvents(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	log := newTestLogger()
	cfg := &config.InstanceConfig{
		WorkDir: t.TempDir(), SessionID: voiceTestSession, InstanceID: voiceTestExecution,
		DurableJournalPath: filepath.Join(t.TempDir(), "delivery.bbolt"),
	}
	processes := process.NewManager(cfg, log)
	t.Cleanup(func() { _ = processes.StopForTeardown(context.Background()) })
	events, err := processes.DeliveryJournal()
	require.NoError(t, err)
	for range 3 {
		_, err = events.Append(ctx, journal.Event{
			SessionID: voiceTestSession, IncarnationID: voiceTestSession, HarnessGeneration: 1,
			StreamID: voiceTestSession, Type: "message_chunk", Payload: []byte(`{"type":"message_chunk"}`),
		})
		require.NoError(t, err)
	}
	require.NoError(t, events.Acknowledge(ctx, voiceTestSession, 2))

	tools := mcpserver.NewChannelBackendClient(log)
	streams := make(chan net.Conn, 4)
	server := httptest.NewUnstartedServer(api.NewServer(cfg, processes, nil, tools, log).Router())
	server.Config.ConnState = func(conn net.Conn, state http.ConnState) {
		if state == http.StateHijacked {
			streams <- conn
		}
	}
	server.Start()
	t.Cleanup(server.Close)
	host, portText, err := net.SplitHostPort(server.Listener.Addr().String())
	require.NoError(t, err)
	port, err := strconv.Atoi(portText)
	require.NoError(t, err)
	client := agentctl.NewClient(host, port, log)
	t.Cleanup(client.Close)

	manager := NewStreamManager(log, StreamCallbacks{}, echoMCPHandler{}, nil)
	manager.reattachBackoff = []time.Duration{10 * time.Millisecond, 100 * time.Millisecond, time.Second}
	t.Cleanup(manager.Wait)
	execution := &AgentExecution{
		ID: voiceTestExecution, SessionID: voiceTestSession, TaskID: "voice-task",
		DeliveryMode: DurableDeliveryV1, agentctl: client,
	}
	ask := func() {
		t.Helper()
		var reply struct {
			Text string `json:"text"`
		}
		require.NoError(t, tools.RequestPayload(ctx, ws.ActionMCPReadBoard, map[string]string{"task_id": "voice-task"}, &reply))
		require.Equal(t, "the board", reply.Text)
	}

	manager.ConnectMCPStream(execution)
	ask()
	require.NoError(t, (<-streams).Close())
	<-streams // the stream it dialed again
	ask()
}
