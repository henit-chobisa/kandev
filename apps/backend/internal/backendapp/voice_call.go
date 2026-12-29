package backendapp

import (
	"context"
	"fmt"
	"net"
	"strconv"
	"strings"
	"time"

	"github.com/kandev/kandev/internal/agent/runtime/lifecycle"
	"github.com/kandev/kandev/internal/common/logger"
	gateways "github.com/kandev/kandev/internal/gateway/websocket"
	"github.com/kandev/kandev/internal/orchestrator"
	"github.com/kandev/kandev/internal/task/models"
	sqliterepo "github.com/kandev/kandev/internal/task/repository/sqlite"
	taskservice "github.com/kandev/kandev/internal/task/service"
	"github.com/kandev/kandev/internal/thinkingboard"
	"github.com/kandev/kandev/internal/voicecall"
)

// voiceCallMessages stores a call's message through the task service, which
// publishes it, and finds old ones in the repository.
type voiceCallMessages struct {
	*taskservice.Service
	repo *sqliterepo.Repository
}

func (m voiceCallMessages) ListMessagesByTypeSince(
	ctx context.Context, messageType models.MessageType, since time.Time,
) ([]*models.Message, error) {
	return m.repo.ListMessagesByTypeSince(ctx, messageType, since)
}

// newVoiceCallService wires voice calls into the lifecycle doors, the prompt
// path and the WebSocket actions, and closes calls a previous run left open.
func newVoiceCallService(
	ctx context.Context, log *logger.Logger, gateway *gateways.Gateway,
	taskSvc *taskservice.Service, taskRepo *sqliterepo.Repository,
	orchestratorSvc *orchestrator.Service, lifecycleMgr *lifecycle.Manager,
	board *thinkingboard.Service, dataDir, hookURL string,
) *voicecall.Service {
	briefing := callBriefing{tasks: taskRepo, summaries: taskSvc}
	service := voicecall.NewService(voicecall.Deps{
		Agent:    lifecycleMgr,
		Sessions: orchestratorSvc,
		Messages: voiceCallMessages{Service: taskSvc, repo: taskRepo},
		Terminal: func() voicecall.Terminal {
			if runner := lifecycleMgr.GetInteractiveRunner(); runner != nil {
				return runner
			}
			return nil
		},
		DataDir: dataDir,
		HookURL: hookURL,
		Opening: func(ctx context.Context, taskID string) (string, error) {
			opening, err := briefing.opening(ctx, taskID)
			if err != nil {
				return "", err
			}
			return strings.Join([]string{fmt.Sprintf(callRules, taskID), board.CallPrompt(taskID), opening}, "\n\n"), nil
		},
	}, log)
	lifecycleMgr.SetVoiceCallGuard(service)
	orchestratorSvc.SetVoiceCalls(service)
	service.RegisterHandlers(gateway.Dispatcher)
	board.SetOnCall(service.IsOnCall)
	registerThinkingBoard(gateway, taskSvc, board, service, log)
	if err := service.Reconcile(ctx); err != nil {
		log.Warn(fmt.Sprintf("failed to close interrupted voice calls: %v", err))
	}
	return service
}

// loopbackHost is this computer, as seen from itself.
const loopbackHost = "127.0.0.1"

// voiceCallHookURL is the address the hidden Claude, on this computer, reaches
// the permission hook at.
func voiceCallHookURL(host string, port int) string {
	switch strings.TrimSpace(host) {
	case "", "0.0.0.0", "::", "localhost":
		host = loopbackHost
	}
	return "http://" + net.JoinHostPort(strings.TrimSpace(host), strconv.Itoa(port)) + voicecall.HookPath
}
