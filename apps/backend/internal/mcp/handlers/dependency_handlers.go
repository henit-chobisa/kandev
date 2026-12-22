package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	ws "github.com/kandev/kandev/pkg/websocket"

	"github.com/kandev/kandev/internal/task/models"
	taskrepo "github.com/kandev/kandev/internal/task/repository"
	"github.com/kandev/kandev/internal/task/service"
)

// dependencyMutationPayload is the wire shape for both dependency tools.
type dependencyMutationPayload struct {
	TaskID          string `json:"task_id"`
	DependsOnTaskID string `json:"depends_on_task_id"`
}

// handleAddTaskDependency backs add_task_dependency_kandev.
func (h *Handlers) handleAddTaskDependency(ctx context.Context, msg *ws.Message) (*ws.Message, error) {
	req, errMsg := decodeDependencyMutation(msg)
	if errMsg != nil {
		return errMsg, nil
	}
	err := h.taskSvc.AddDependency(ctx, req.TaskID, req.DependsOnTaskID)
	if err != nil {
		var cycle *service.CycleError
		if errors.As(err, &cycle) {
			return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation, cycle.Error(),
				map[string]interface{}{"cycle": cycle.Path})
		}
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation, err.Error(), nil)
	}
	return h.dependencyResult(ctx, msg, req.TaskID)
}

// handleRemoveTaskDependency backs remove_task_dependency_kandev. Removing an
// absent edge succeeds.
func (h *Handlers) handleRemoveTaskDependency(ctx context.Context, msg *ws.Message) (*ws.Message, error) {
	req, errMsg := decodeDependencyMutation(msg)
	if errMsg != nil {
		return errMsg, nil
	}
	if err := h.taskSvc.RemoveDependency(ctx, req.TaskID, req.DependsOnTaskID); err != nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation, err.Error(), nil)
	}
	return h.dependencyResult(ctx, msg, req.TaskID)
}

func decodeDependencyMutation(msg *ws.Message) (*dependencyMutationPayload, *ws.Message) {
	var req dependencyMutationPayload
	if err := json.Unmarshal(msg.Payload, &req); err != nil {
		errMsg, _ := ws.NewError(msg.ID, msg.Action, ws.ErrorCodeBadRequest, "Invalid payload: "+err.Error(), nil)
		return nil, errMsg
	}
	if req.TaskID == "" || req.DependsOnTaskID == "" {
		errMsg, _ := ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation,
			"task_id and depends_on_task_id are required", nil)
		return nil, errMsg
	}
	return &req, nil
}

// dependencyResult returns the task's resulting dependency projection so the
// agent sees the effect of its own call without a follow-up read.
func (h *Handlers) dependencyResult(ctx context.Context, msg *ws.Message, taskID string) (*ws.Message, error) {
	task, err := h.taskSvc.GetTask(ctx, taskID)
	if err != nil || task == nil {
		return ws.NewResponse(msg.ID, msg.Action, map[string]interface{}{keyTaskID: taskID})
	}
	views := h.taskSvc.BuildDependencyViews(ctx, []*models.Task{task})
	view := views[taskID]
	dependsOn := make([]string, 0, len(view.DependsOn))
	for _, ref := range view.DependsOn {
		dependsOn = append(dependsOn, ref.ID)
	}
	return ws.NewResponse(msg.ID, msg.Action, map[string]interface{}{
		keyTaskID:        taskID,
		"blocked":        view.Blocked,
		"blocked_reason": view.BlockedReason,
		"depends_on":     dependsOn,
	})
}

// UnblockedTaskLauncher starts a task whose blockers were just edited away,
// the same way a finished predecessor does. Implemented by the orchestrator.
type UnblockedTaskLauncher interface {
	LaunchIfUnblocked(ctx context.Context, taskID string)
}

// setTaskBlockersPayload is the wire shape for set_task_blockers_kandev.
// BlockedBy is the complete new set; an empty list clears every blocker.
type setTaskBlockersPayload struct {
	TaskID       string    `json:"task_id"`
	SenderTaskID string    `json:"sender_task_id"`
	BlockedBy    *[]string `json:"blocked_by"`
}

// handleSetTaskBlockers backs set_task_blockers_kandev: a lead replaces the
// full list of tasks one of its direct children waits for. The edge set goes
// through the task service's ReplaceDependencies, which owns the self, cycle
// and workspace checks. When the edit leaves the child with nothing to wait
// for, its deferred launch fires as if its last blocker had finished.
func (h *Handlers) handleSetTaskBlockers(ctx context.Context, msg *ws.Message) (*ws.Message, error) {
	var req setTaskBlockersPayload
	if err := json.Unmarshal(msg.Payload, &req); err != nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeBadRequest, "Invalid payload: "+err.Error(), nil)
	}
	req.TaskID = strings.TrimSpace(req.TaskID)
	req.SenderTaskID = strings.TrimSpace(req.SenderTaskID)
	if req.TaskID == "" {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation, "task_id is required", nil)
	}
	if req.SenderTaskID == "" {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation,
			"sender_task_id is required (the calling agent's MCP server must supply this)", nil)
	}
	if req.BlockedBy == nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation,
			"blocked_by is required: the full list of tasks to wait for, or [] to clear", nil)
	}
	if h.taskSvc == nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeInternalError, "task service is not configured", nil)
	}
	sender, errResp := h.loadBlockerEditTask(ctx, msg, req.SenderTaskID, "sender")
	if errResp != nil {
		return errResp, nil
	}
	target, errResp := h.loadBlockerEditTask(ctx, msg, req.TaskID, "target")
	if errResp != nil {
		return errResp, nil
	}
	if !canDirectParentAccess(sender, target) {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeForbidden,
			"only a task's direct parent in the same workspace can change what it waits for", nil)
	}
	blockedBy := make([]string, 0, len(*req.BlockedBy))
	for _, id := range *req.BlockedBy {
		id = strings.TrimSpace(id)
		if id == target.ID {
			return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation, "a task cannot wait for itself", nil)
		}
		blockedBy = append(blockedBy, id)
	}
	if err := h.taskSvc.ReplaceDependencies(ctx, target.ID, blockedBy); err != nil {
		return setTaskBlockersError(msg, err)
	}
	if h.unblockedLauncher != nil {
		h.unblockedLauncher.LaunchIfUnblocked(ctx, target.ID)
	}
	return h.dependencyResult(ctx, msg, target.ID)
}

func (h *Handlers) loadBlockerEditTask(ctx context.Context, msg *ws.Message, taskID, role string) (*models.Task, *ws.Message) {
	task, err := h.taskSvc.GetTask(ctx, taskID)
	if err != nil && !errors.Is(err, taskrepo.ErrTaskNotFound) {
		resp, _ := ws.NewError(msg.ID, msg.Action, ws.ErrorCodeInternalError, "failed to look up "+role+" task", nil)
		return nil, resp
	}
	if err != nil || task == nil {
		resp, _ := ws.NewError(msg.ID, msg.Action, ws.ErrorCodeNotFound, role+" task not found", nil)
		return nil, resp
	}
	return task, nil
}

// setTaskBlockersError turns a ReplaceDependencies failure into a plain
// message the calling agent can act on.
func setTaskBlockersError(msg *ws.Message, err error) (*ws.Message, error) {
	var cycle *service.CycleError
	switch {
	case errors.As(err, &cycle):
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation,
			"these blockers would make tasks wait for each other in a loop: "+strings.Join(cycle.Path, " → "),
			map[string]interface{}{"cycle": cycle.Path})
	case errors.Is(err, service.ErrInvalidDependencySet):
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation, err.Error(), nil)
	case errors.Is(err, taskrepo.ErrTaskNotFound):
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation,
			"every blocked_by id must be a task in the same workspace: "+err.Error(), nil)
	default:
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeInternalError, "failed to set task blockers", nil)
	}
}
