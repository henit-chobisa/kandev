package handlers

import (
	"context"
	"testing"

	ws "github.com/kandev/kandev/pkg/websocket"
	"github.com/stretchr/testify/require"
)

// A child's question reaches a busy Lead inside the Lead's running turn; it is
// not left waiting in the queue for a turn end.
func TestHandleAskParentQuestion_SteersIntoBusyParent(t *testing.T) {
	svc, repo := newTestTaskService(t)
	_, child, parentSession, childSession := seedParentQuestionScenario(t, svc, repo)
	h, orch := newMessageTaskHandler(t, svc, repo)
	steerer := &steerableOrchestrator{fakeOrchestrator: orch, steerEnabled: true}
	h.sessionLauncher = steerer
	h.inputPauser = &recordingClarificationInputPauser{}

	resp, err := h.handleAskParentQuestion(context.Background(), parentQuestionMessage(t, child.ID, childSession.ID))
	require.NoError(t, err)
	require.Equal(t, ws.MessageTypeResponse, resp.Type)

	require.Len(t, steerer.steerCalls, 1)
	require.Contains(t, steerer.steerCalls[0], "Which database should I use?")
	require.Equal(t, 0, orch.queue.GetStatus(context.Background(), parentSession.ID).Count)
}
