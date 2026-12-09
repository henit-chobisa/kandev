package mcp

import (
	"context"
	"errors"
	"math"

	ws "github.com/kandev/kandev/pkg/websocket"
	"github.com/mark3labs/mcp-go/mcp"
	"github.com/mark3labs/mcp-go/server"
)

const openPanelSentText = "Panel open request sent to the task page. Nothing opens if the page is not open."

// open_panel_kandev argument names.
const (
	openPanelArgKind     = "kind"
	openPanelArgPath     = "path"
	openPanelArgLine     = "line"
	openPanelArgRepo     = "repo"
	openPanelArgURL      = "url"
	openPanelArgPRNumber = "pr_number"
	openPanelArgPluginID = "plugin_id"
	openPanelArgPanel    = "panel"
	openPanelArgParams   = "params"
)

// registerOpenPanelTool registers the tool that asks the open task page to
// open or focus one of its existing tabs.
func (s *Server) registerOpenPanelTool() {
	s.mcpServer.AddTool(
		mcp.NewTool("open_panel_kandev",
			mcp.WithDescription("Ask the open page of your task to open or focus a tab: a file (optional line), a diff, the task's GitHub pull request, a browser tab at an http or https URL, or a plugin panel. Nothing is stored; nothing opens if the page is not open, and an unknown plugin panel is ignored. Only your own task is within your reach. kind=pr needs a GitHub pull request on the task; GitLab merge requests are not supported."),
			mcp.WithString(mcpKeyTaskID, mcp.Description("Your current task. Defaults to it when omitted; any other task is rejected.")),
			mcp.WithString(openPanelArgKind, mcp.Required(), mcp.Enum("file", "diff", "pr", "browser", "plugin"), mcp.Description("The tab to open.")),
			mcp.WithString(openPanelArgPath, mcp.Description("file, diff: path relative to the repository root.")),
			mcp.WithNumber(openPanelArgLine, mcp.Description("file: optional 1-based line for the cursor.")),
			mcp.WithString(openPanelArgRepo, mcp.Description("file, diff: optional repository name in a multi-repository task. pr: optional repository name when two PRs share a number.")),
			mcp.WithString(openPanelArgURL, mcp.Description("browser: an http or https URL. A tab already at this URL is focused; otherwise a new browser tab opens.")),
			mcp.WithNumber(openPanelArgPRNumber, mcp.Description("pr: optional PR number. Defaults to the task's first PR.")),
			mcp.WithString(openPanelArgPluginID, mcp.Description("plugin: the plugin ID, for example kandev-plugin-documents.")),
			mcp.WithString(openPanelArgPanel, mcp.Description("plugin: the registered panel ID, for example documents.")),
			mcp.WithObject(openPanelArgParams, mcp.Description("plugin: optional string values passed to the panel, for example {\"file\":\"brief.md\"}.")),
		),
		s.wrapHandler("open_panel_kandev", s.openPanelHandler()),
	)
}

// openPanelHandler forwards one open request for the caller's own task.
func (s *Server) openPanelHandler() server.ToolHandlerFunc {
	return func(ctx context.Context, req mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		if explicit := req.GetString(mcpKeyTaskID, ""); s.taskID != "" && explicit != "" && explicit != s.taskID {
			return mcp.NewToolResultError("open_panel_kandev only opens panels on your own task"), nil
		}
		taskID, err := s.resolveTaskID(req)
		if err != nil {
			return mcp.NewToolResultError("task_id is required"), nil
		}
		payload, err := openPanelPayload(taskID, req.GetArguments())
		if err != nil {
			return mcp.NewToolResultError(err.Error()), nil
		}
		if err := s.backend.RequestPayload(ctx, ws.ActionMCPOpenPanel, payload, nil); err != nil {
			return mcp.NewToolResultError(err.Error()), nil
		}
		return mcp.NewToolResultText(openPanelSentText), nil
	}
}

// openPanelPayload copies the tool arguments into the backend payload. It
// rejects non-string params and non-whole numbers, which a typed decode on
// the backend would only report as a raw JSON error.
func openPanelPayload(taskID string, args map[string]any) (map[string]any, error) {
	payload := map[string]any{mcpKeyTaskID: taskID}
	for _, key := range []string{openPanelArgKind, openPanelArgPath, openPanelArgRepo, openPanelArgURL, openPanelArgPluginID, openPanelArgPanel} {
		if value, ok := args[key].(string); ok && value != "" {
			payload[key] = value
		}
	}
	line, hasLine, err := wholeNumberArg(args, openPanelArgLine)
	if err != nil {
		return nil, err
	}
	if hasLine {
		if line < 1 {
			return nil, errors.New("line must be 1 or more")
		}
		payload[openPanelArgLine] = line
	}
	prNumber, hasPR, err := wholeNumberArg(args, openPanelArgPRNumber)
	if err != nil {
		return nil, err
	}
	if hasPR {
		if prNumber < 1 {
			return nil, errors.New("pr_number must be 1 or more")
		}
		payload[openPanelArgPRNumber] = prNumber
	}
	if raw, ok := args[openPanelArgParams]; ok && raw != nil {
		params, err := stringParams(raw)
		if err != nil {
			return nil, err
		}
		payload[openPanelArgParams] = params
	}
	return payload, nil
}

func wholeNumberArg(args map[string]any, key string) (int, bool, error) {
	raw, ok := args[key]
	if !ok || raw == nil {
		return 0, false, nil
	}
	value, ok := raw.(float64)
	if !ok || value != math.Trunc(value) || math.Abs(value) > math.MaxInt32 {
		return 0, false, errors.New(key + " must be a whole number")
	}
	return int(value), true, nil
}

func stringParams(raw any) (map[string]string, error) {
	object, ok := raw.(map[string]any)
	if !ok {
		return nil, errors.New("params must be an object")
	}
	params := make(map[string]string, len(object))
	for key, value := range object {
		text, ok := value.(string)
		if !ok {
			return nil, errors.New("params values must be strings")
		}
		params[key] = text
	}
	return params, nil
}
