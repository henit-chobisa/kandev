package handlers

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/kandev/kandev/internal/auth/authn"
	"github.com/kandev/kandev/internal/authz"
	"github.com/kandev/kandev/internal/events"
	taskmodels "github.com/kandev/kandev/internal/task/models"
	ws "github.com/kandev/kandev/pkg/websocket"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestValidateOpenPanel(t *testing.T) {
	long := strings.Repeat("a", 1025)
	manyParams := map[string]string{}
	for i := 0; i < 17; i++ {
		manyParams[strings.Repeat("k", i+1)] = "v"
	}
	cases := []struct {
		name    string
		req     OpenPanelRequest
		wantErr string
	}{
		{"file", OpenPanelRequest{Kind: "file", Path: "apps/web/package.json", Line: 20}, ""},
		{"diff", OpenPanelRequest{Kind: "diff", Path: "main.go"}, ""},
		{"pr", OpenPanelRequest{Kind: "pr"}, ""},
		{"browser", OpenPanelRequest{Kind: "browser", URL: "http://127.0.0.1:3000/x"}, ""},
		{"plugin", OpenPanelRequest{Kind: "plugin", PluginID: "kandev-plugin-documents", Panel: "documents", Params: map[string]string{"file": "brief.md"}}, ""},
		{"missing kind", OpenPanelRequest{}, "kind must be one of file, diff, pr, browser, plugin"},
		{"unknown kind", OpenPanelRequest{Kind: "terminal"}, "kind must be one of file, diff, pr, browser, plugin"},
		{"file without path", OpenPanelRequest{Kind: "file"}, "path is required"},
		{"diff without path", OpenPanelRequest{Kind: "diff"}, "path is required"},
		{"line below 1", OpenPanelRequest{Kind: "file", Path: "a.go", Line: -1}, "line must be 1 or more"},
		{"absolute path", OpenPanelRequest{Kind: "file", Path: "/etc/passwd"}, "path must be relative to the repository, without .. or ~"},
		{"parent path", OpenPanelRequest{Kind: "file", Path: "a/../../b"}, "path must be relative to the repository, without .. or ~"},
		{"home path", OpenPanelRequest{Kind: "file", Path: "~/.ssh/id_rsa"}, "path must be relative to the repository, without .. or ~"},
		{"long path", OpenPanelRequest{Kind: "file", Path: long}, "path must be at most 1024 characters"},
		{"browser without url", OpenPanelRequest{Kind: "browser"}, "url is required"},
		{"javascript url", OpenPanelRequest{Kind: "browser", URL: "javascript:alert(1)"}, "url must be an http or https URL"},
		{"upper javascript url", OpenPanelRequest{Kind: "browser", URL: "JAVASCRIPT:alert(1)"}, "url must be an http or https URL"},
		{"data url", OpenPanelRequest{Kind: "browser", URL: "data:text/html,<b>x</b>"}, "url must be an http or https URL"},
		{"file url", OpenPanelRequest{Kind: "browser", URL: "file:///etc/passwd"}, "url must be an http or https URL"},
		{"url without host", OpenPanelRequest{Kind: "browser", URL: "http:///nohost"}, "url must be an http or https URL"},
		{"url with leading space", OpenPanelRequest{Kind: "browser", URL: " http://x"}, "url must be an http or https URL"},
		{"long url", OpenPanelRequest{Kind: "browser", URL: "http://x/" + strings.Repeat("a", 2048)}, "url must be at most 2048 characters"},
		{"plugin without id", OpenPanelRequest{Kind: "plugin", Panel: "documents"}, "plugin_id is required"},
		{"plugin without panel", OpenPanelRequest{Kind: "plugin", PluginID: "p"}, "panel is required"},
		{"too many params", OpenPanelRequest{Kind: "plugin", PluginID: "p", Panel: "x", Params: manyParams}, "params must have at most 16 entries"},
		{"long param value", OpenPanelRequest{Kind: "plugin", PluginID: "p", Panel: "x", Params: map[string]string{"file": long}}, "params keys must be at most 64 characters and values at most 1024"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := validateOpenPanel(tc.req)
			if tc.wantErr == "" {
				require.NoError(t, err)
				return
			}
			require.EqualError(t, err, tc.wantErr)
		})
	}
}

func TestPickPR(t *testing.T) {
	prs := []TaskPRInfo{
		{Owner: "acme", Repo: "web", Number: 7},
		{Owner: "acme", Repo: "api", Number: 9},
		{Owner: "acme", Repo: "cli", Number: 9},
	}
	cases := []struct {
		name    string
		prs     []TaskPRInfo
		number  int
		repo    string
		wantKey string
		wantErr string
	}{
		{name: "no PRs", wantErr: "no pull request on this task"},
		{name: "number absent", prs: prs, number: 3, wantErr: "pull request #3 is not on this task"},
		{name: "number present", prs: prs, number: 9, wantKey: "acme/api/9"},
		{name: "number in named repo", prs: prs, number: 9, repo: "cli", wantKey: "acme/cli/9"},
		{name: "default first", prs: prs, wantKey: "acme/web/7"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			pr, err := pickPR(tc.prs, tc.number, tc.repo)
			if tc.wantErr != "" {
				require.EqualError(t, err, tc.wantErr)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tc.wantKey, fmt.Sprintf("%s/%s/%d", pr.Owner, pr.Repo, pr.Number))
		})
	}
}

type staticPRLister map[string][]TaskPRInfo

func (l staticPRLister) ListTaskPRsByTaskIDs(_ context.Context, ids []string) (map[string][]TaskPRInfo, error) {
	out := map[string][]TaskPRInfo{}
	for _, id := range ids {
		out[id] = l[id]
	}
	return out, nil
}

func TestHandleOpenPanel(t *testing.T) {
	svc, repo := newTestTaskService(t)
	const workspaceID = "ws-open-panel"
	require.NoError(t, repo.CreateWorkspace(t.Context(), &taskmodels.Workspace{ID: workspaceID, Name: "w", OwnerID: "owner"}))
	require.NoError(t, repo.CreateTask(t.Context(), &taskmodels.Task{ID: "task-1", WorkspaceID: workspaceID, Title: "t"}))
	require.NoError(t, repo.UpsertWorkspaceMember(t.Context(), &taskmodels.WorkspaceMember{
		WorkspaceID: workspaceID, UserID: "viewer", Role: string(authz.WorkspaceRoleViewer),
	}))
	viewer := authn.WithIdentity(context.Background(), authn.Identity{UserID: "viewer", Role: authn.RoleMember})
	lister := staticPRLister{"task-1": {{Owner: "owner", Repo: "repo", Number: 7}}}

	cases := []struct {
		name     string
		ctx      context.Context
		lister   TaskPRLister
		payload  map[string]any
		wantCode string
		wantKey  string
	}{
		{name: "write denied", ctx: viewer, lister: lister, payload: map[string]any{"task_id": "task-1", "kind": "pr"}, wantCode: ws.ErrorCodeForbidden},
		{name: "unknown task", ctx: context.Background(), lister: lister, payload: map[string]any{"task_id": "missing", "kind": "diff", "path": "a.go"}, wantCode: ws.ErrorCodeNotFound},
		{name: "no PR lister", ctx: context.Background(), payload: map[string]any{"task_id": "task-1", "kind": "pr"}, wantCode: ws.ErrorCodeValidation},
		{name: "pr happy path", ctx: context.Background(), lister: lister, payload: map[string]any{"task_id": "task-1", "kind": "pr"}, wantKey: "owner/repo/7"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			eventBus := &recordingEventBus{}
			h := &Handlers{taskSvc: svc, eventBus: eventBus, logger: testLogger(t)}
			if tc.lister != nil {
				h.SetTaskPRLister(tc.lister)
			}
			d := ws.NewDispatcher()
			h.RegisterHandlers(d)
			resp, err := d.Dispatch(tc.ctx, makeWSMessage(t, ws.ActionMCPOpenPanel, tc.payload))
			require.NoError(t, err)
			if tc.wantCode != "" {
				assertWSError(t, resp, tc.wantCode)
				assert.Empty(t, eventBus.events, "a refused request must not publish")
				return
			}
			require.Equal(t, ws.MessageTypeResponse, resp.Type)
			require.Len(t, eventBus.events, 1)
			assert.Equal(t, events.TaskPanelOpenRequested, eventBus.events[0].Type)
			event, ok := eventBus.events[0].Data.(PanelOpenEvent)
			require.True(t, ok)
			assert.Equal(t, tc.wantKey, event.PRKey)
			assert.Equal(t, "task-1", event.TaskID)
		})
	}
}
