package handlers

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	mcpscope "github.com/kandev/kandev/internal/mcp/scope"
	"github.com/kandev/kandev/internal/task/models"
	"github.com/kandev/kandev/internal/task/service"
	ws "github.com/kandev/kandev/pkg/websocket"
)

func commandCtx(workspaceID, taskID string) context.Context {
	return mcpscope.WithPrincipal(context.Background(), mcpscope.Principal{
		WorkspaceID: workspaceID, CallerTaskID: taskID, CallerSessionID: "sess-" + taskID,
	})
}

// list/save/report_command_kandev, run in order against one real store. Rows
// build on earlier rows (the drafts saved above are listed below).
func TestRepoCommandTools(t *testing.T) {
	svc, repo := newTestTaskService(t)
	ctx := context.Background()
	for _, wsID := range []string{"ws-1", "ws-2"} {
		require.NoError(t, repo.CreateWorkspace(ctx, &models.Workspace{ID: wsID, Name: wsID}))
	}
	require.NoError(t, repo.CreateRepository(ctx, &models.Repository{ID: "repo-1", WorkspaceID: "ws-1", Name: "repo"}))
	require.NoError(t, repo.CreateRepository(ctx, &models.Repository{ID: "repo-2", WorkspaceID: "ws-2", Name: "other"}))
	require.NoError(t, repo.CreateRepository(ctx, &models.Repository{ID: "repo-3", WorkspaceID: "ws-1", Name: "web"}))
	require.NoError(t, repo.CreateWorkflow(ctx, &models.Workflow{ID: "wf-1", WorkspaceID: "ws-1", Name: "Board"}))
	taskWithRepos := func(title string, repoIDs ...string) string {
		created, err := svc.CreateTask(ctx, &service.CreateTaskRequest{WorkspaceID: "ws-1", WorkflowID: "wf-1", Title: title})
		require.NoError(t, err)
		for i, repoID := range repoIDs {
			require.NoError(t, repo.CreateTaskRepository(ctx, &models.TaskRepository{
				TaskID: created.Task.ID, RepositoryID: repoID, BaseBranch: "main", Position: i}))
		}
		return created.Task.ID
	}
	oneRepoTask := taskWithRepos("one repo", "repo-1")
	twoRepoTask := taskWithRepos("two repos", "repo-1", "repo-3")
	for _, s := range []*models.RepositoryScript{
		{ID: "root", RepositoryID: "repo-1", Name: "Stack up", Command: "make up"},
		{ID: "apps", RepositoryID: "repo-1", Name: "Install", Command: "pnpm i", Path: "apps"},
		{ID: "backend", RepositoryID: "repo-1", Name: "Migrate", Command: "make migrate", Path: "apps/backend"},
		{ID: "by-b", RepositoryID: "repo-1", Name: "Other", Command: "true", Path: "apps/web", CreatedByTaskID: "task-b"},
	} {
		require.NoError(t, repo.CreateRepositoryScript(ctx, s))
	}
	h := &Handlers{taskSvc: svc, logger: testLogger(t).WithFields()}
	handlers := map[string]func(context.Context, *ws.Message) (*ws.Message, error){
		ws.ActionMCPListCommands:  h.handleListCommands,
		ws.ActionMCPSaveCommand:   h.handleSaveCommand,
		ws.ActionMCPReportCommand: h.handleReportCommand,
	}
	save := func(name, command string) map[string]interface{} {
		return map[string]interface{}{"repository_id": "repo-1", "name": name, "command": command, "path": "apps/web", "when": "before e2e"}
	}

	tests := []struct {
		name    string
		ctx     context.Context
		action  string
		payload map[string]interface{}
		errCode string
		errHas  []string
		check   func(t *testing.T, out map[string]interface{})
	}{
		{name: "no task session is refused", ctx: ctx, action: ws.ActionMCPListCommands,
			payload: map[string]interface{}{"repository_id": "repo-1"}, errCode: ws.ErrorCodeValidation},
		{name: "repository in another workspace reads as not found", ctx: commandCtx("ws-1", "task-a"), action: ws.ActionMCPListCommands,
			payload: map[string]interface{}{"repository_id": "repo-2"}, errCode: ws.ErrorCodeNotFound},
		{name: "save publishes at once", ctx: commandCtx("ws-1", "task-a"), action: ws.ActionMCPSaveCommand,
			payload: save("Web dev", "pnpm dev"),
			check: func(t *testing.T, out map[string]interface{}) {
				assert.Equal(t, true, out["created"])
				assert.Equal(t, models.RepositoryScriptStatusPublished, out["status"])
				assert.Equal(t, "apps/web", out["path"])
			}},
		{name: "same name and path updates the caller's command", ctx: commandCtx("ws-1", "task-a"), action: ws.ActionMCPSaveCommand,
			payload: save("Web dev", "pnpm --filter web dev"),
			check: func(t *testing.T, out map[string]interface{}) {
				assert.Equal(t, false, out["created"])
				assert.Equal(t, "pnpm --filter web dev", out["command"])
			}},
		{name: "same name and path updates another task's command, last writer wins", ctx: commandCtx("ws-1", "task-a"), action: ws.ActionMCPSaveCommand,
			payload: save("Other", "make other"),
			check: func(t *testing.T, out map[string]interface{}) {
				assert.Equal(t, false, out["created"])
				assert.Equal(t, "by-b", out["id"])
				assert.Equal(t, "make other", out["command"])
			}},
		{name: "env var references are allowed", ctx: commandCtx("ws-1", "task-a"), action: ws.ActionMCPSaveCommand,
			payload: save("Call API", `curl -H "Authorization: Bearer $API_TOKEN" http://127.0.0.1:8100/healthz`),
			check:   func(t *testing.T, out map[string]interface{}) { assert.Equal(t, true, out["created"]) }},
		{name: "sk- key is rejected", ctx: commandCtx("ws-1", "task-a"), action: ws.ActionMCPSaveCommand,
			payload: save("Bad", "OPENAI_API_KEY=sk-abcdefghijklmnop run"), errCode: ws.ErrorCodeValidation},
		{name: "ghp_ token is rejected", ctx: commandCtx("ws-1", "task-a"), action: ws.ActionMCPSaveCommand,
			payload: save("Bad", "gh auth login --with-token ghp_abcdefghijklmnopqrstu"), errCode: ws.ErrorCodeValidation},
		{name: "xox token is rejected", ctx: commandCtx("ws-1", "task-a"), action: ws.ActionMCPSaveCommand,
			payload: save("Bad", "SLACK=xoxb-1234-abcd run"), errCode: ws.ErrorCodeValidation},
		{name: "literal Bearer token is rejected", ctx: commandCtx("ws-1", "task-a"), action: ws.ActionMCPSaveCommand,
			payload: save("Bad", `curl -H "Authorization: Bearer abc123"`), errCode: ws.ErrorCodeValidation},
		{name: "long hex string is rejected", ctx: commandCtx("ws-1", "task-a"), action: ws.ActionMCPSaveCommand,
			payload: save("Bad", "API_KEY=0123456789abcdef0123456789abcdef run"), errCode: ws.ErrorCodeValidation},
		{name: "long base64 string is rejected", ctx: commandCtx("ws-1", "task-a"), action: ws.ActionMCPSaveCommand,
			payload: save("Bad", "TOKEN=aGVsbG8gd29ybGQgdGhpcyBpcyBhIHRva2VuMTIz run"), errCode: ws.ErrorCodeValidation},
		{name: "path outside the repository is rejected", ctx: commandCtx("ws-1", "task-a"), action: ws.ActionMCPSaveCommand,
			payload: map[string]interface{}{"repository_id": "repo-1", "name": "Up", "command": "ls", "path": "../x", "when": "w"},
			errCode: ws.ErrorCodeValidation},
		{name: "missing when is rejected", ctx: commandCtx("ws-1", "task-a"), action: ws.ActionMCPSaveCommand,
			payload: map[string]interface{}{"repository_id": "repo-1", "name": "Up", "command": "ls"}, errCode: ws.ErrorCodeValidation},
		{name: "another task's list for a folder returns it and its parents, saves included", ctx: commandCtx("ws-1", "task-c"), action: ws.ActionMCPListCommands,
			payload: map[string]interface{}{"repository_id": "repo-1", "path": "apps/web/src"},
			check: func(t *testing.T, out map[string]interface{}) {
				assert.Equal(t, []string{"Call API", "Install", "Other", "Stack up", "Web dev"}, commandNames(t, out))
			}},
		{name: "list for the whole repo returns every command", ctx: commandCtx("ws-1", "task-c"), action: ws.ActionMCPListCommands,
			payload: map[string]interface{}{"repository_id": "repo-1"},
			check: func(t *testing.T, out map[string]interface{}) {
				assert.Equal(t, []string{"Call API", "Install", "Migrate", "Other", "Stack up", "Web dev"}, commandNames(t, out))
			}},
		{name: "omitted repository_id uses the task's only repository", ctx: commandCtx("ws-1", oneRepoTask), action: ws.ActionMCPListCommands,
			payload: map[string]interface{}{"path": "apps/backend"},
			check: func(t *testing.T, out map[string]interface{}) {
				assert.Equal(t, []string{"Install", "Migrate", "Stack up"}, commandNames(t, out))
			}},
		{name: "omitted repository_id on a two-repository task names both", ctx: commandCtx("ws-1", twoRepoTask), action: ws.ActionMCPSaveCommand,
			payload: map[string]interface{}{"name": "Up", "command": "make up", "when": "always"},
			errCode: ws.ErrorCodeValidation,
			errHas:  []string{"repo-1 (repo)", "repo-3 (web)"}},
		{name: "failure report marks stale and counts", ctx: commandCtx("ws-1", "task-c"), action: ws.ActionMCPReportCommand,
			payload: map[string]interface{}{"id": "root", "ok": false, "note": "port 5432 busy"},
			check: func(t *testing.T, out map[string]interface{}) {
				assert.Equal(t, true, out["stale"])
				assert.Equal(t, float64(1), out["fail_count"])
			}},
		{name: "success report clears stale and keeps the count", ctx: commandCtx("ws-1", "task-c"), action: ws.ActionMCPReportCommand,
			payload: map[string]interface{}{"id": "root", "ok": true},
			check: func(t *testing.T, out map[string]interface{}) {
				assert.Equal(t, false, out["stale"])
				assert.Equal(t, float64(1), out["fail_count"])
			}},
		{name: "report without ok is rejected", ctx: commandCtx("ws-1", "task-c"), action: ws.ActionMCPReportCommand,
			payload: map[string]interface{}{"id": "root"}, errCode: ws.ErrorCodeValidation},
		{name: "report from another workspace reads as not found", ctx: commandCtx("ws-2", "task-z"), action: ws.ActionMCPReportCommand,
			payload: map[string]interface{}{"id": "root", "ok": false}, errCode: ws.ErrorCodeNotFound},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			resp, err := handlers[tt.action](tt.ctx, makeWSMessage(t, tt.action, tt.payload))
			require.NoError(t, err)
			if tt.errCode != "" {
				assertWSError(t, resp, tt.errCode)
				for _, part := range tt.errHas {
					assert.Contains(t, string(resp.Payload), part)
				}
				return
			}
			require.Equal(t, ws.MessageTypeResponse, resp.Type, string(resp.Payload))
			var out map[string]interface{}
			require.NoError(t, json.Unmarshal(resp.Payload, &out))
			tt.check(t, out)
		})
	}

	t.Run("a task may create at most five commands", func(t *testing.T) {
		caller := commandCtx("ws-1", "task-d")
		for i := 0; i < 5; i++ {
			resp, err := h.handleSaveCommand(caller, makeWSMessage(t, ws.ActionMCPSaveCommand, save(fmt.Sprintf("C%d", i), "true")))
			require.NoError(t, err)
			require.Equal(t, ws.MessageTypeResponse, resp.Type, string(resp.Payload))
		}
		resp, err := h.handleSaveCommand(caller, makeWSMessage(t, ws.ActionMCPSaveCommand, save("C5", "true")))
		require.NoError(t, err)
		assertWSError(t, resp, ws.ErrorCodeValidation)
		resp, err = h.handleSaveCommand(caller, makeWSMessage(t, ws.ActionMCPSaveCommand, save("C0", "false")))
		require.NoError(t, err)
		require.Equal(t, ws.MessageTypeResponse, resp.Type, "updating an existing command is not a new save")
	})
}

func commandNames(t *testing.T, out map[string]interface{}) []string {
	t.Helper()
	raw, ok := out["commands"].([]interface{})
	require.True(t, ok, "commands must be an array")
	names := make([]string, 0, len(raw))
	for _, item := range raw {
		names = append(names, item.(map[string]interface{})["name"].(string))
	}
	sort.Strings(names)
	return names
}
