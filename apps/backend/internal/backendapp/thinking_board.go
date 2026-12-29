package backendapp

import (
	"context"

	"github.com/kandev/kandev/internal/authz"
	"github.com/kandev/kandev/internal/common/logger"
	gateways "github.com/kandev/kandev/internal/gateway/websocket"
	taskservice "github.com/kandev/kandev/internal/task/service"
	"github.com/kandev/kandev/internal/thinkingboard"
	"github.com/kandev/kandev/internal/voicecall"
	"go.uber.org/zap"
)

// registerThinkingBoard serves the board to the task page. Opening it during a
// call tells the Claude on that call. The agent's tools reach the board through
// the MCP handlers.
func registerThinkingBoard(
	gateway *gateways.Gateway, taskSvc *taskservice.Service,
	board *thinkingboard.Service, calls *voicecall.Service, log *logger.Logger,
) {
	authorize := func(ctx context.Context, taskID string) error {
		return taskSvc.AuthorizeTaskScope(ctx, taskID, authz.ScopeTaskWrite)
	}
	board.RegisterHandlers(gateway.Dispatcher, authorize, func(taskID, sessionID string) {
		if !calls.IsOnCall(sessionID) {
			return
		}
		news := thinkingboard.Opened + "\n\n" + board.PromptNote(taskID, sessionID)
		if err := calls.Tell(context.Background(), taskID, sessionID, news); err != nil {
			log.Warn("failed to tell the call about the thinking board",
				zap.String("session_id", sessionID), zap.Error(err))
		}
	})
}
