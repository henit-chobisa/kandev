package orchestrator

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/kandev/kandev/internal/task/models"
	v1 "github.com/kandev/kandev/pkg/api/v1"
)

type childEndedDelivery struct {
	taskID    string
	sessionID string
	prompt    string
	metadata  map[string]interface{}
}

func TestNotifyParentOfEndedChild(t *testing.T) {
	cases := []struct {
		name            string
		state           v1.TaskState
		events          int
		parentEphemeral bool
		parentNoSession bool
		wantMessages    int
	}{
		{name: "failed child with live parent", state: v1.TaskStateFailed, events: 1, wantMessages: 1},
		{name: "cancelled child with live parent", state: v1.TaskStateCancelled, events: 1, wantMessages: 1},
		{name: "completed child leaves the wake to on_children_completed", state: v1.TaskStateCompleted, events: 1},
		{name: "duplicate event sends one message", state: v1.TaskStateFailed, events: 2, wantMessages: 1},
		{name: "ephemeral parent", state: v1.TaskStateFailed, events: 1, parentEphemeral: true},
		{name: "parent without an active session", state: v1.TaskStateFailed, events: 1, parentNoSession: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			repo := setupTestRepo(t)
			now := time.Now().UTC()
			requireNoError(t, repo.CreateWorkspace(ctx, &models.Workspace{ID: "ws1", Name: "Test", CreatedAt: now, UpdatedAt: now}))
			requireNoError(t, repo.CreateWorkflow(ctx, &models.Workflow{ID: "wf1", WorkspaceID: "ws1", Name: "WF", CreatedAt: now, UpdatedAt: now}))
			requireNoError(t, repo.CreateTask(ctx, &models.Task{
				ID: "parent", WorkspaceID: "ws1", WorkflowID: "wf1", WorkflowStepID: "step_wait",
				IsEphemeral: tc.parentEphemeral, Title: "Lead", State: v1.TaskStateInProgress, CreatedAt: now, UpdatedAt: now,
			}))
			if !tc.parentNoSession {
				requireNoError(t, repo.CreateTaskSession(ctx, &models.TaskSession{
					ID: "parent-session", TaskID: "parent", State: models.TaskSessionStateWaitingForInput, StartedAt: now, UpdatedAt: now,
				}))
			}
			requireNoError(t, repo.CreateTask(ctx, &models.Task{
				ID: "child", WorkspaceID: "ws1", WorkflowID: "wf1", ParentID: "parent",
				Title: "Build the thing", State: tc.state, CreatedAt: now, UpdatedAt: now,
			}))

			svc := createEngineService(t, repo, newMockStepGetter(), &mockAgentManager{repoForExecutionLookup: repo})
			var got []childEndedDelivery
			svc.SetChildEndedMessenger(func(_ context.Context, taskID string, session *models.TaskSession, prompt string, metadata map[string]interface{}) error {
				got = append(got, childEndedDelivery{taskID: taskID, sessionID: session.ID, prompt: prompt, metadata: metadata})
				return nil
			})

			for i := 0; i < tc.events; i++ {
				svc.notifyParentOfEndedChild(ctx, "child", tc.state)
			}

			if len(got) != tc.wantMessages {
				t.Fatalf("messages = %d, want %d", len(got), tc.wantMessages)
			}
			if tc.wantMessages == 0 {
				return
			}
			msg := got[0]
			if msg.taskID != "parent" || msg.sessionID != "parent-session" {
				t.Fatalf("delivered to %s/%s, want parent/parent-session", msg.taskID, msg.sessionID)
			}
			wantPrefix := "Child task [Build the thing](/t/child) ended as " + string(tc.state) + "."
			if !strings.HasPrefix(msg.prompt, wantPrefix) {
				t.Fatalf("prompt = %q, want prefix %q", msg.prompt, wantPrefix)
			}
			if msg.metadata[MetaKeyChildEndedNotice] != true || msg.metadata["sender_task_id"] != "child" ||
				msg.metadata[MetaKeyChildEndedState] != string(tc.state) {
				t.Fatalf("metadata = %+v, want the Kandev child-ended marker", msg.metadata)
			}
		})
	}
}
