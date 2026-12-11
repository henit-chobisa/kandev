package handlers

import (
	"context"
	"encoding/json"
	"errors"

	mcpscope "github.com/kandev/kandev/internal/mcp/scope"
	"github.com/kandev/kandev/internal/task/models"
	"github.com/kandev/kandev/internal/task/service"
	ws "github.com/kandev/kandev/pkg/websocket"
)

// Repo commands (list/save/report_command_kandev). The caller's task and
// workspace come from the trusted MCP principal, never from the payload.

type listCommandsPayload struct {
	RepositoryID string `json:"repository_id"`
	Path         string `json:"path"`
}

type saveCommandPayload struct {
	RepositoryID string `json:"repository_id"`
	Name         string `json:"name"`
	Command      string `json:"command"`
	Path         string `json:"path"`
	When         string `json:"when"`
	Check        string `json:"check"`
}

type reportCommandPayload struct {
	ID   string `json:"id"`
	OK   *bool  `json:"ok"`
	Note string `json:"note"`
}

func commandView(script *models.RepositoryScript) map[string]interface{} {
	return map[string]interface{}{
		"id":      script.ID,
		"name":    script.Name,
		"path":    script.Path,
		"when":    script.WhenToUse,
		"check":   script.CheckCommand,
		"command": script.Command,
		"status":  script.Status,
		"stale":   script.Stale,
	}
}

// commandPrincipal returns the calling task session's identity, or an error
// response when the call has none.
func commandPrincipal(ctx context.Context, msg *ws.Message) (mcpscope.Principal, *ws.Message) {
	principal, ok := mcpscope.PrincipalFromContext(ctx)
	if !ok || principal.WorkspaceID == "" {
		errMsg, _ := ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation,
			"repo commands need a task session", nil)
		return principal, errMsg
	}
	return principal, nil
}

func (h *Handlers) commandError(msg *ws.Message, err error) (*ws.Message, error) {
	switch {
	case errors.Is(err, service.ErrCommandValidation):
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation, err.Error(), nil)
	case errors.Is(err, service.ErrCommandNotFound):
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeNotFound, err.Error(), nil)
	default:
		h.logger.Error("repo command failed: " + err.Error())
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeInternalError, "repo command failed", nil)
	}
}

// handleListCommands backs list_commands_kandev.
func (h *Handlers) handleListCommands(ctx context.Context, msg *ws.Message) (*ws.Message, error) {
	var req listCommandsPayload
	if err := json.Unmarshal(msg.Payload, &req); err != nil || req.RepositoryID == "" {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation, "repository_id is required", nil)
	}
	principal, errMsg := commandPrincipal(ctx, msg)
	if errMsg != nil {
		return errMsg, nil
	}
	scripts, err := h.taskSvc.ListRepositoryCommands(ctx, req.RepositoryID, req.Path, principal.WorkspaceID, principal.CallerTaskID)
	if err != nil {
		return h.commandError(msg, err)
	}
	views := make([]map[string]interface{}, 0, len(scripts))
	for _, script := range scripts {
		views = append(views, commandView(script))
	}
	return ws.NewResponse(msg.ID, msg.Action, map[string]interface{}{"commands": views})
}

// handleSaveCommand backs save_command_kandev.
func (h *Handlers) handleSaveCommand(ctx context.Context, msg *ws.Message) (*ws.Message, error) {
	var req saveCommandPayload
	if err := json.Unmarshal(msg.Payload, &req); err != nil || req.RepositoryID == "" {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation, "repository_id is required", nil)
	}
	principal, errMsg := commandPrincipal(ctx, msg)
	if errMsg != nil {
		return errMsg, nil
	}
	script, created, err := h.taskSvc.SaveRepositoryCommand(ctx, service.SaveRepositoryCommandRequest{
		RepositoryID: req.RepositoryID,
		WorkspaceID:  principal.WorkspaceID,
		CallerTaskID: principal.CallerTaskID,
		Name:         req.Name,
		Command:      req.Command,
		Path:         req.Path,
		When:         req.When,
		Check:        req.Check,
	})
	if err != nil {
		return h.commandError(msg, err)
	}
	view := commandView(script)
	view["created"] = created
	return ws.NewResponse(msg.ID, msg.Action, view)
}

// handleReportCommand backs report_command_kandev.
func (h *Handlers) handleReportCommand(ctx context.Context, msg *ws.Message) (*ws.Message, error) {
	var req reportCommandPayload
	if err := json.Unmarshal(msg.Payload, &req); err != nil || req.ID == "" || req.OK == nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation, "id and ok are required", nil)
	}
	principal, errMsg := commandPrincipal(ctx, msg)
	if errMsg != nil {
		return errMsg, nil
	}
	script, err := h.taskSvc.ReportRepositoryCommand(ctx, req.ID, principal.WorkspaceID, *req.OK, req.Note)
	if err != nil {
		return h.commandError(msg, err)
	}
	view := commandView(script)
	view["fail_count"] = script.FailCount
	return ws.NewResponse(msg.ID, msg.Action, view)
}
