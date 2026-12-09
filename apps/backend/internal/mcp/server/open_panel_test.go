package mcp

import (
	"testing"

	ws "github.com/kandev/kandev/pkg/websocket"
	"github.com/mark3labs/mcp-go/mcp"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestOpenPanelTool(t *testing.T) {
	cases := []struct {
		name        string
		args        map[string]interface{}
		wantError   string
		wantPayload map[string]interface{}
	}{
		{
			name:      "other task",
			args:      map[string]interface{}{"task_id": "task-B", "kind": "pr"},
			wantError: "open_panel_kandev only opens panels on your own task",
		},
		{
			name:      "non-string params",
			args:      map[string]interface{}{"kind": "plugin", "plugin_id": "p", "panel": "x", "params": map[string]interface{}{"file": 3}},
			wantError: "params values must be strings",
		},
		{
			name:      "fractional line",
			args:      map[string]interface{}{"kind": "file", "path": "a.go", "line": 2.5},
			wantError: "line must be a whole number",
		},
		{
			name: "own task forwarded",
			args: map[string]interface{}{"task_id": "task-A", "kind": "file", "path": "a.go", "line": 20, "params": map[string]interface{}{"file": "b.md"}},
			wantPayload: map[string]interface{}{
				"task_id": "task-A", "kind": "file", "path": "a.go", "line": 20, "params": map[string]string{"file": "b.md"},
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			backend := &testBackend{}
			s := newTaskModeServer(t, backend, "task-A")
			result := callTool(t, s, "open_panel_kandev", tc.args)
			require.NotEmpty(t, result.Content)
			text, ok := result.Content[0].(mcp.TextContent)
			require.True(t, ok)
			if tc.wantError != "" {
				assert.True(t, result.IsError)
				assert.Equal(t, tc.wantError, text.Text)
				assert.Empty(t, backend.lastAction, "a refused call must not reach the backend")
				return
			}
			assert.False(t, result.IsError, text.Text)
			assert.Equal(t, openPanelSentText, text.Text)
			assert.Equal(t, ws.ActionMCPOpenPanel, backend.lastAction)
			assert.Equal(t, tc.wantPayload, backend.lastPayload)
		})
	}
}
