package handlers

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/kandev/kandev/internal/task/models"
	ws "github.com/kandev/kandev/pkg/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Busy is not stuck: without delivery_mode a message steers into the running
// turn, a child may steer a question up to its busy parent, and an explicit
// interrupt tells the agent to resume what it was doing.
func TestHandleMessageTask_SteersByDefaultAndUpward(t *testing.T) {
	cases := []struct {
		name       string
		upward     bool
		mode       string
		wantStatus string
		wantSteers int
		wantQueued int
	}{
		{name: "omitted mode from the parent steers", mode: "", wantStatus: "steered", wantSteers: 1},
		{name: "explicit queued still queues", mode: "queued", wantStatus: "queued", wantQueued: 1},
		{name: "child steers up to its busy parent", upward: true, mode: "steer", wantStatus: "steered", wantSteers: 1},
		{name: "omitted mode from the child steers up", upward: true, mode: "", wantStatus: "steered", wantSteers: 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			svc, repo := newTestTaskService(t)
			parent, child, childSess := seedChildTaskWithSession(t, svc, repo, models.TaskSessionStateRunning)
			sender, target, targetSess := parent, child, childSess
			if tc.upward {
				parentSess := &models.TaskSession{ID: "sess-parent", TaskID: parent.ID, IsPrimary: true, State: models.TaskSessionStateCreated}
				require.NoError(t, repo.CreateTaskSession(context.Background(), parentSess))
				require.NoError(t, repo.UpdateTaskSessionState(context.Background(), parentSess.ID, models.TaskSessionStateRunning, ""))
				sender, target, targetSess = child, parent, parentSess
			}
			h, orch := newMessageTaskHandler(t, svc, repo)
			steerer := &steerableOrchestrator{fakeOrchestrator: orch, steerEnabled: true}
			h.sessionLauncher = steerer

			payload := senderPayload(target.ID, "question for you", sender.ID)
			if tc.mode != "" {
				payload["delivery_mode"] = tc.mode
			}
			resp, err := h.handleMessageTask(context.Background(), makeWSMessage(t, ws.ActionMCPMessageTask, payload))
			require.NoError(t, err)
			require.Equal(t, ws.MessageTypeResponse, resp.Type)
			var out map[string]interface{}
			require.NoError(t, json.Unmarshal(resp.Payload, &out))
			assert.Equal(t, tc.wantStatus, out["status"])
			assert.Len(t, steerer.steerCalls, tc.wantSteers)
			assert.Equal(t, tc.wantQueued, orch.queue.GetStatus(context.Background(), targetSess.ID).Count)
			assert.Empty(t, orch.interruptCalls)
		})
	}
}

func TestHandleMessageTask_InterruptTellsAgentToResume(t *testing.T) {
	svc, repo := newTestTaskService(t)
	parent, child, _ := seedChildTaskWithSession(t, svc, repo, models.TaskSessionStateRunning)
	h, orch := newMessageTaskHandler(t, svc, repo)

	msg := makeWSMessage(t, ws.ActionMCPMessageTask, senderPayloadWithMode(child.ID, "stop and look at this", parent.ID, "interrupt"))
	resp, err := h.handleMessageTask(context.Background(), msg)
	require.NoError(t, err)
	require.Equal(t, ws.MessageTypeResponse, resp.Type)
	require.Len(t, orch.interruptCalls, 1)
	entries := orch.queue.GetStatus(context.Background(), orch.interruptCalls[0].sessionID).Entries
	for _, e := range entries {
		assert.Contains(t, e.Content, "resume what you were doing")
	}
}
