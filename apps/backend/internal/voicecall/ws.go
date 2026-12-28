package voicecall

import (
	"context"
	"errors"
	"os/exec"

	ws "github.com/kandev/kandev/pkg/websocket"
)

type wsRequest struct {
	SessionID string `json:"session_id"`
	Muted     bool   `json:"muted"`
	RequestID string `json:"request_id"`
	Behavior  string `json:"behavior"`
}

// RegisterHandlers registers the call's WebSocket actions.
func (s *Service) RegisterHandlers(d *ws.Dispatcher) {
	d.RegisterFunc(ws.ActionVoiceCallStart, s.wsStart)
	d.RegisterFunc(ws.ActionVoiceCallEnd, s.wsAction(func(ctx context.Context, r wsRequest) error {
		return s.End(ctx, r.SessionID)
	}))
	d.RegisterFunc(ws.ActionVoiceCallMute, s.wsAction(func(ctx context.Context, r wsRequest) error {
		return s.Mute(ctx, r.SessionID, r.Muted)
	}))
	d.RegisterFunc(ws.ActionVoiceCallAnswer, s.wsAction(func(ctx context.Context, r wsRequest) error {
		return s.Answer(ctx, r.SessionID, r.RequestID, r.Behavior)
	}))
	d.RegisterFunc(ws.ActionVoiceCallCancelWait, s.wsAction(func(ctx context.Context, r wsRequest) error {
		return s.CancelWait(ctx, r.SessionID)
	}))
	d.RegisterFunc(ws.ActionVoiceCallMicAccess, s.wsAction(func(ctx context.Context, _ wsRequest) error {
		return s.openMicSettings(ctx)
	}))
}

// openMicSettings shows the macOS microphone list on this computer. A browser
// and the desktop app may not open that link themselves.
func (s *Service) openMicSettings(ctx context.Context) error {
	if !ws.IsLocalClient(ctx) {
		return errors.New("only this computer can open its settings")
	}
	return exec.CommandContext(ctx, "/usr/bin/open",
		"x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone").Run()
}

func parseRequest(msg *ws.Message) (wsRequest, error) {
	var request wsRequest
	if err := msg.ParsePayload(&request); err != nil {
		return request, err
	}
	if request.SessionID == "" {
		return request, errors.New("session_id is required")
	}
	return request, nil
}

func (s *Service) wsStart(ctx context.Context, msg *ws.Message) (*ws.Message, error) {
	request, err := parseRequest(msg)
	if err != nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeBadRequest, err.Error(), nil)
	}
	if err := s.deps.Sessions.AuthorizeVoiceCall(ctx, request.SessionID); err != nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeForbidden, "not allowed", nil)
	}
	// The call outlives the request.
	callID, err := s.Start(context.WithoutCancel(ctx), request.SessionID, ws.IsLocalClient(ctx))
	var refusal *StartError
	if errors.As(err, &refusal) {
		return ws.NewError(msg.ID, msg.Action, refusal.Code, refusal.Text,
			map[string]interface{}{"other_task_id": refusal.OtherTaskID})
	}
	if err != nil {
		s.logError("failed to start voice call", request.SessionID, err)
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeInternalError, "Couldn't start the call", nil)
	}
	return ws.NewResponse(msg.ID, msg.Action, map[string]string{"call_id": callID})
}

func (s *Service) wsAction(act func(context.Context, wsRequest) error) func(context.Context, *ws.Message) (*ws.Message, error) {
	return func(ctx context.Context, msg *ws.Message) (*ws.Message, error) {
		request, err := parseRequest(msg)
		if err != nil {
			return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeBadRequest, err.Error(), nil)
		}
		if err := s.deps.Sessions.AuthorizeVoiceCall(ctx, request.SessionID); err != nil {
			return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeForbidden, "not allowed", nil)
		}
		if err := act(ctx, request); err != nil {
			return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeNotFound, err.Error(), nil)
		}
		return ws.NewResponse(msg.ID, msg.Action, map[string]bool{"success": true})
	}
}
