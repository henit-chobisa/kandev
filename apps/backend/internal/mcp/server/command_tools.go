package mcp

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/mark3labs/mcp-go/mcp"
	"github.com/mark3labs/mcp-go/server"

	ws "github.com/kandev/kandev/pkg/websocket"
)

// Repo commands: repository scripts agents read, save and report on, so a
// repo operation worked out once (db up, migrate, dev server) is reused by
// every later agent instead of being worked out again.
const (
	listCommandsDesc = `Call this FIRST, before you work out how to start, build, migrate, test or run anything in a repository. Returns saved commands for the folder and its parents (path "" = whole repo). For each command: run its check first and skip the command if the check passes; otherwise run the command with your own shell, then call report_command_kandev. Omit repository_id when your task has one repository.`

	saveCommandDesc = `After you work out a repeatable repo operation (start a database, migrate, start the stack, run the dev server, run the tests), save it so later agents run it instead of working it out again. The command is shared with every later agent at once; saving the same name and path again updates it. Never put secrets in a command: reference them as environment variables ($NAME). Up to 5 new commands per task.`

	repositoryIDArgDesc = "The repository. Omit it to use your task's repository; a task with several repositories must name one."

	reportCommandDesc = `Report the result after you run a command from list_commands_kandev. ok=false counts a failure and marks the command stale so a person can fix it; ok=true clears stale. Put the short reason for a failure in note.`
)

func (s *Server) registerCommandTools() {
	s.mcpServer.AddTool(
		mcp.NewTool("list_commands_kandev",
			mcp.WithDescription(listCommandsDesc),
			mcp.WithReadOnlyHintAnnotation(true),
			mcp.WithDestructiveHintAnnotation(false),
			mcp.WithIdempotentHintAnnotation(true),
			mcp.WithOpenWorldHintAnnotation(false),
			mcp.WithString(mcpKeyRepositoryID, mcp.Description(repositoryIDArgDesc)),
			mcp.WithString("path", mcp.Description(`Repo-relative folder you work in, e.g. "apps/backend". Omit or "" for the whole repo.`)),
		),
		s.wrapHandler("list_commands_kandev", s.commandHandler(ws.ActionMCPListCommands, nil, []string{mcpKeyRepositoryID, "path"})),
	)
	s.mcpServer.AddTool(
		mcp.NewTool("save_command_kandev",
			mcp.WithDescription(saveCommandDesc),
			mcp.WithDestructiveHintAnnotation(false),
			mcp.WithIdempotentHintAnnotation(true),
			mcp.WithOpenWorldHintAnnotation(false),
			mcp.WithString(mcpKeyRepositoryID, mcp.Description(repositoryIDArgDesc)),
			mcp.WithString("name", mcp.Required(), mcp.Description(`Short name, e.g. "Start the database".`)),
			mcp.WithString("command", mcp.Required(), mcp.Description("The shell command, run from the folder in path. Secrets only as $ENV_VAR references.")),
			mcp.WithString("path", mcp.Description(`Repo-relative folder the command runs in; "" for the repo root.`)),
			mcp.WithString("when", mcp.Required(), mcp.Description("When an agent needs this command, in one sentence.")),
			mcp.WithString("check", mcp.Description("Optional command that exits 0 when the work is already done, e.g. a port or health probe.")),
		),
		s.wrapHandler("save_command_kandev", s.commandHandler(ws.ActionMCPSaveCommand,
			[]string{"name", "command", "when"}, []string{mcpKeyRepositoryID, "path", "check"})),
	)
	s.mcpServer.AddTool(
		mcp.NewTool("report_command_kandev",
			mcp.WithDescription(reportCommandDesc),
			mcp.WithDestructiveHintAnnotation(false),
			mcp.WithIdempotentHintAnnotation(false),
			mcp.WithOpenWorldHintAnnotation(false),
			mcp.WithString("id", mcp.Required(), mcp.Description("The command id from list_commands_kandev.")),
			mcp.WithBoolean("ok", mcp.Required(), mcp.Description("true if the command did its work, false if it failed.")),
			mcp.WithString("note", mcp.Description("Optional short note, e.g. the error line.")),
		),
		s.wrapHandler("report_command_kandev", s.reportCommandHandler()),
	)
}

// commandHandler forwards the named string arguments. Required ones must be
// non-empty; the caller's identity is added by the backend, not here.
func (s *Server) commandHandler(action string, required, optional []string) server.ToolHandlerFunc {
	return func(ctx context.Context, req mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		payload := make(map[string]interface{}, len(required)+len(optional))
		for _, key := range required {
			value := strings.TrimSpace(req.GetString(key, ""))
			if value == "" {
				return mcp.NewToolResultError(key + " is required"), nil
			}
			payload[key] = value
		}
		for _, key := range optional {
			payload[key] = req.GetString(key, "")
		}
		return s.forwardCommand(ctx, action, payload)
	}
}

func (s *Server) reportCommandHandler() server.ToolHandlerFunc {
	return func(ctx context.Context, req mcp.CallToolRequest) (*mcp.CallToolResult, error) {
		id := strings.TrimSpace(req.GetString("id", ""))
		if id == "" {
			return mcp.NewToolResultError("id is required"), nil
		}
		ok, err := req.RequireBool("ok")
		if err != nil {
			return mcp.NewToolResultError("ok is required (true or false)"), nil
		}
		return s.forwardCommand(ctx, ws.ActionMCPReportCommand, map[string]interface{}{
			"id":   id,
			"ok":   ok,
			"note": req.GetString("note", ""),
		})
	}
}

func (s *Server) forwardCommand(ctx context.Context, action string, payload map[string]interface{}) (*mcp.CallToolResult, error) {
	var result map[string]interface{}
	if err := s.backend.RequestPayload(ctx, action, payload, &result); err != nil {
		return mcp.NewToolResultError(err.Error()), nil
	}
	data, _ := json.MarshalIndent(result, "", "  ")
	return mcp.NewToolResultText(string(data)), nil
}
