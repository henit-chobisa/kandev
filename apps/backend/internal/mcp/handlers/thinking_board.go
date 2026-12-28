package handlers

import (
	"context"
	"encoding/json"

	"github.com/kandev/kandev/internal/authz"
	"github.com/kandev/kandev/internal/thinkingboard"
	ws "github.com/kandev/kandev/pkg/websocket"
)

// thinkingBoardRequest is the payload of the three board tools.
type thinkingBoardRequest struct {
	TaskID    string                `json:"task_id"`
	SessionID string                `json:"session_id"`
	Drawing   thinkingboard.Drawing `json:"drawing"`
	Steps     []thinkingboard.Step  `json:"steps"`
}

// handleThinkingBoard draws, walks or reads the board of the caller's task. The
// reply text goes back to the agent as it is.
func (h *Handlers) handleThinkingBoard(ctx context.Context, msg *ws.Message) (*ws.Message, error) {
	var req thinkingBoardRequest
	if err := json.Unmarshal(msg.Payload, &req); err != nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeBadRequest, "Invalid payload: "+err.Error(), nil)
	}
	if h.thinkingBoard == nil || h.taskSvc == nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeInternalError, "the thinking board is not available", nil)
	}
	if err := h.taskSvc.AuthorizeTaskScope(ctx, req.TaskID, authz.ScopeTaskWrite); err != nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeNotFound, "task not found", nil)
	}
	var text string
	var err error
	switch msg.Action {
	case ws.ActionMCPDrawBoard:
		text, err = h.thinkingBoard.Draw(ctx, req.TaskID, req.SessionID, req.Drawing)
	case ws.ActionMCPWalkBoard:
		text, err = h.thinkingBoard.Walk(ctx, req.TaskID, req.SessionID, req.Steps)
	default:
		text, err = h.thinkingBoard.Read(req.TaskID, req.SessionID)
	}
	if err != nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation, err.Error(), nil)
	}
	return ws.NewResponse(msg.ID, msg.Action, map[string]string{"text": text})
}
