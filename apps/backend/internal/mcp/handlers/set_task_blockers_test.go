package handlers

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	officesqlite "github.com/kandev/kandev/internal/office/repository/sqlite"
	"github.com/kandev/kandev/internal/task/models"
	v1 "github.com/kandev/kandev/pkg/api/v1"
	ws "github.com/kandev/kandev/pkg/websocket"
)

type recordingUnblockedLauncher struct{ calls []string }

func (l *recordingUnblockedLauncher) LaunchIfUnblocked(_ context.Context, taskID string) {
	l.calls = append(l.calls, taskID)
}

// One table for set_task_blockers_kandev: who may edit, what the edit may
// name, and what the child waits for afterwards.
func TestHandleSetTaskBlockers(t *testing.T) {
	tests := []struct {
		name       string
		sender     string
		target     string
		blockedBy  []string
		omitList   bool
		wantCode   string
		wantDeps   []string
		wantLaunch bool
	}{
		{name: "parent clears every blocker", sender: "lead", target: "card-b", blockedBy: []string{}, wantDeps: []string{}, wantLaunch: true},
		{name: "parent replaces with two", sender: "lead", target: "card-b", blockedBy: []string{"card-a", "card-c"}, wantDeps: []string{"card-a", "card-c"}, wantLaunch: true},
		{name: "missing list is refused", sender: "lead", target: "card-b", omitList: true, wantCode: ws.ErrorCodeValidation},
		{name: "self block is refused", sender: "lead", target: "card-b", blockedBy: []string{"card-b"}, wantCode: ws.ErrorCodeValidation},
		{name: "cycle is refused", sender: "lead", target: "card-a", blockedBy: []string{"card-b"}, wantCode: ws.ErrorCodeValidation},
		{name: "other workspace is refused", sender: "lead", target: "card-b", blockedBy: []string{"foreign"}, wantCode: ws.ErrorCodeValidation},
		{name: "unknown id is refused", sender: "lead", target: "card-b", blockedBy: []string{"nope"}, wantCode: ws.ErrorCodeValidation},
		{name: "sibling may not edit", sender: "card-a", target: "card-b", blockedBy: []string{}, wantCode: ws.ErrorCodeForbidden},
		{name: "grandparent may not edit", sender: "boss", target: "card-b", blockedBy: []string{}, wantCode: ws.ErrorCodeForbidden},
		{name: "child may not edit parent", sender: "card-b", target: "lead", blockedBy: []string{}, wantCode: ws.ErrorCodeForbidden},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			ctx := context.Background()
			h, launcher := setTaskBlockersFixture(t)
			payload := map[string]interface{}{"task_id": tt.target, "sender_task_id": tt.sender}
			if !tt.omitList {
				payload["blocked_by"] = tt.blockedBy
			}
			resp, err := h.handleSetTaskBlockers(ctx, makeWSMessage(t, ws.ActionMCPSetTaskBlockers, payload))
			require.NoError(t, err)
			if tt.wantCode != "" {
				assertWSError(t, resp, tt.wantCode)
				require.Empty(t, launcher.calls)
				require.Equal(t, []string{"card-a"}, dependsOnIDs(t, h, "card-b"), "a refused edit must leave card-b's blockers alone")
				return
			}
			require.NotEqual(t, ws.MessageTypeError, resp.Type, "%s", resp.Payload)
			var out struct {
				DependsOn []string `json:"depends_on"`
			}
			require.NoError(t, resp.ParsePayload(&out))
			require.ElementsMatch(t, tt.wantDeps, out.DependsOn)
			if tt.wantLaunch {
				require.Equal(t, []string{tt.target}, launcher.calls)
			}
		})
	}
}

// setTaskBlockersFixture builds: boss → lead → {card-a, card-b, card-c},
// card-b waits for card-a, and "foreign" lives in another workspace.
func setTaskBlockersFixture(t *testing.T) (*Handlers, *recordingUnblockedLauncher) {
	t.Helper()
	ctx := context.Background()
	taskSvc, repo, _, _, database, _ := newTestTaskServiceWithWorkflowDBAndEventBus(t)
	blockers, err := officesqlite.NewWithDB(database, database, testLogger(t))
	require.NoError(t, err)
	taskSvc.SetBlockerRepository(blockers)
	now := time.Now().UTC()
	for _, wsID := range []string{"ws-1", "ws-2"} {
		require.NoError(t, repo.CreateWorkspace(ctx, &models.Workspace{ID: wsID, Name: wsID, CreatedAt: now, UpdatedAt: now}))
		require.NoError(t, repo.CreateWorkflow(ctx, &models.Workflow{ID: "wf-" + wsID, WorkspaceID: wsID, Name: "Board", CreatedAt: now, UpdatedAt: now}))
	}
	tasks := []*models.Task{
		{ID: "boss", WorkspaceID: "ws-1"},
		{ID: "lead", WorkspaceID: "ws-1", ParentID: "boss"},
		{ID: "card-a", WorkspaceID: "ws-1", ParentID: "lead"},
		{ID: "card-b", WorkspaceID: "ws-1", ParentID: "lead"},
		{ID: "card-c", WorkspaceID: "ws-1", ParentID: "lead"},
		{ID: "foreign", WorkspaceID: "ws-2"},
	}
	for _, task := range tasks {
		task.WorkflowID = "wf-" + task.WorkspaceID
		task.Title = task.ID
		task.State = v1.TaskStateCreated
		task.CreatedAt, task.UpdatedAt = now, now
		require.NoError(t, repo.CreateTask(ctx, task))
	}
	require.NoError(t, taskSvc.AddDependency(ctx, "card-b", "card-a"))
	launcher := &recordingUnblockedLauncher{}
	h := &Handlers{taskSvc: taskSvc, taskRepo: repo, unblockedLauncher: launcher, logger: testLogger(t)}
	return h, launcher
}

func dependsOnIDs(t *testing.T, h *Handlers, taskID string) []string {
	t.Helper()
	ctx := context.Background()
	task, err := h.taskSvc.GetTask(ctx, taskID)
	require.NoError(t, err)
	ids := []string{}
	for _, ref := range h.taskSvc.BuildDependencyViews(ctx, []*models.Task{task})[taskID].DependsOn {
		ids = append(ids, ref.ID)
	}
	return ids
}
