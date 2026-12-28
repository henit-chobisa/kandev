package handlers

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/kandev/kandev/internal/common/logger"
	"github.com/kandev/kandev/internal/task/models"
	"github.com/kandev/kandev/internal/task/service"
	v1 "github.com/kandev/kandev/pkg/api/v1"
	ws "github.com/kandev/kandev/pkg/websocket"
)

type onCallOrchestrator struct{ *steerRecordingOrchestrator }

func (onCallOrchestrator) VoiceCallID(string) string { return "call-1" }

// A message typed while on a call goes to the call: never steered into the
// parked agent, kept as typed, and marked so the call's block shows it.
func TestWSAddMessage_OnAVoiceCall(t *testing.T) {
	now := time.Now().UTC()
	repo := &messageAddSwitchRepo{
		tasks: map[string]*models.Task{
			"t1": {ID: "t1", State: v1.TaskStateInProgress, UpdatedAt: now},
		},
		sessions: map[string]*models.TaskSession{
			"s1": {ID: "s1", TaskID: "t1", State: models.TaskSessionStateWaitingForInput, AgentProfileID: "profile-1", UpdatedAt: now},
		},
		primaryID: "s1",
	}
	log, err := logger.NewLogger(logger.LoggingConfig{Level: "error", Format: "json"})
	require.NoError(t, err)
	svc := service.NewService(service.Repos{
		Workspaces: repo, Tasks: repo, TaskRepos: repo,
		Workflows: repo, Messages: repo, Turns: repo,
		Sessions: repo, GitSnapshots: repo, RepoEntities: repo,
		Executors: repo, Environments: repo, TaskEnvironments: repo,
		Reviews: repo,
	}, nil, log, service.RepositoryDiscoveryConfig{})
	orch := &steerRecordingOrchestrator{steered: make(chan string, 1), prompted: make(chan string, 1)}
	h := NewMessageHandlers(svc, onCallOrchestrator{orch}, log)
	req, err := ws.NewRequest("req-call", ws.ActionMessageAdd, map[string]interface{}{
		"task_id": "t1", "session_id": "s1", "content": "/compact and !ls",
	})
	require.NoError(t, err)

	resp, err := h.wsAddMessage(t.Context(), req)
	require.NoError(t, err)
	require.Equal(t, ws.MessageTypeResponse, resp.Type)

	select {
	case <-orch.prompted:
	case <-orch.steered:
		t.Fatal("a message on a call must not be steered into the parked agent")
	case <-time.After(time.Second):
		t.Fatal("the message was not dispatched")
	}
	repo.messagesMu.Lock()
	defer repo.messagesMu.Unlock()
	require.Len(t, repo.messages, 1)
	assert.Equal(t, "/compact and !ls", repo.messages[0].Content)
	assert.Equal(t, "call-1", repo.messages[0].Metadata["voice_call_id"])
}
