package orchestrator

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// A cut turn that never becomes prompt-ready must not make Send Now stop and
// relaunch the execution: the claim goes back to the queue and the owner gets
// one line.
func TestSendNowNotReadyAgentDoesNotRelaunchAndKeepsQueue(t *testing.T) {
	oldTimeout, oldInterval := agentPromptReadyTimeout, agentPromptReadyInterval
	agentPromptReadyTimeout, agentPromptReadyInterval = 30*time.Millisecond, time.Millisecond
	t.Cleanup(func() { agentPromptReadyTimeout, agentPromptReadyInterval = oldTimeout, oldInterval })

	svc, messages := planCommentSendNowService(t, nil)
	agentMgr := svc.agentManager.(*mockAgentManager)
	agentMgr.isAgentReadyFn = func(context.Context, string) bool { return false }

	runPlanCommentSendNow(t, svc)

	agentMgr.mu.Lock()
	stops := len(agentMgr.stopAgentArgs) + len(agentMgr.stopAgentWithReasonArgs)
	prompts := len(agentMgr.capturedPrompts)
	agentMgr.mu.Unlock()
	require.Zero(t, stops, "send-now must not stop the execution")
	require.Zero(t, prompts, "nothing is prompted while the agent is not ready")
	require.Len(t, svc.messageQueue.GetStatus(context.Background(), "session-1").Entries, 2,
		"the claim returns to the queue")
	messages.mu.Lock()
	defer messages.mu.Unlock()
	require.Len(t, messages.sessionMessages, 1)
	require.Equal(t, sendNowNotDeliveredNotice, messages.sessionMessages[0].content)
}

// A second press while a send-now worker runs joins it: no second cut.
func TestSendNowSecondPressJoinsRunningWorker(t *testing.T) {
	svc, _ := planCommentSendNowService(t, nil)
	svc.sendNowInFlight.Store("session-1", "dispatch-1")

	_, err := svc.SendQueuedNow(context.Background(), "session-1", QueueSendNowScopeAll, "")

	require.ErrorIs(t, err, ErrSendNowConflict)
}
