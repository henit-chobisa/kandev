package thinkingboard

import (
	"context"

	ws "github.com/kandev/kandev/pkg/websocket"
)

type wsRequest struct {
	TaskID    string `json:"task_id"`
	SessionID string `json:"session_id"`
	Open      bool   `json:"open"`
}

// RegisterHandlers registers what the task page asks for: the boards, and to
// record that a person opened or closed them. onOpen runs when the board goes
// from closed to open.
func (s *Service) RegisterHandlers(
	d *ws.Dispatcher,
	authorize func(ctx context.Context, taskID string) error,
	onOpen func(taskID, sessionID string),
) {
	action := func(act func(wsRequest) (any, error)) func(context.Context, *ws.Message) (*ws.Message, error) {
		return func(ctx context.Context, msg *ws.Message) (*ws.Message, error) {
			var request wsRequest
			if err := msg.ParsePayload(&request); err != nil {
				return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeBadRequest, err.Error(), nil)
			}
			if err := authorize(ctx, request.TaskID); err != nil {
				return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeNotFound, "task not found", nil)
			}
			result, err := act(request)
			if err != nil {
				return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeInternalError, err.Error(), nil)
			}
			return ws.NewResponse(msg.ID, msg.Action, result)
		}
	}
	d.RegisterFunc(ws.ActionThinkingBoardGet, action(func(r wsRequest) (any, error) {
		boards, err := s.Get(r.TaskID)
		return map[string]Boards{"boards": boards}, err
	}))
	d.RegisterFunc(ws.ActionThinkingBoardSetOpen, action(func(r wsRequest) (any, error) {
		if s.SetOpen(r.TaskID, r.Open) && onOpen != nil {
			onOpen(r.TaskID, r.SessionID)
		}
		return map[string]bool{"open": r.Open}, nil
	}))
}
