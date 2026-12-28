package orchestrator

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/kandev/kandev/internal/orchestrator/executor"
	"github.com/kandev/kandev/internal/orchestrator/watcher"
	"github.com/kandev/kandev/internal/task/models"
	wfmodels "github.com/kandev/kandev/internal/workflow/models"
	"github.com/stretchr/testify/require"
)

type fakeVoiceCalls struct {
	onCall, settleOnly, waiting bool

	mu        sync.Mutex
	typed     []string
	cancelled []string
	started   []string
}

func (f *fakeVoiceCalls) IsOnCall(string) bool { return f.onCall }

func (f *fakeVoiceCalls) CallID(string) string { return "" }

func (f *fakeVoiceCalls) TypeIntoCall(_ context.Context, _, text string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.typed = append(f.typed, text)
	return nil
}

func (f *fakeVoiceCalls) Cancel(_ context.Context, sessionID string) error {
	f.cancelled = append(f.cancelled, sessionID)
	return nil
}

func (f *fakeVoiceCalls) TakeSettleOnly(string) bool { return f.settleOnly }

func (f *fakeVoiceCalls) HasWaitingCall(string) bool { return f.waiting }

func (f *fakeVoiceCalls) StartWaitingCall(sessionID string) { f.started = append(f.started, sessionID) }

func (f *fakeVoiceCalls) CancelWaitingCall(_ context.Context, sessionID, _ string) {
	f.cancelled = append(f.cancelled, sessionID)
}

func (f *fakeVoiceCalls) typedText() []string {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.typed...)
}

// voiceCallFixture is a running session on a step that moves on when a turn
// completes, with a voice call in the given state.
func voiceCallFixture(t *testing.T, calls *fakeVoiceCalls) (*Service, *mockAgentManager) {
	t.Helper()
	repo := setupTestRepo(t)
	seedSession(t, repo, "t1", "s1", "step1")

	stepGetter := newMockStepGetter()
	stepGetter.steps["step1"] = &wfmodels.WorkflowStep{
		ID: "step1", WorkflowID: "wf1", Name: "Build", Position: 0,
		Events: wfmodels.StepEvents{OnTurnComplete: []wfmodels.OnTurnCompleteAction{
			{Type: wfmodels.OnTurnCompleteMoveToNext},
		}},
	}
	stepGetter.steps["step2"] = &wfmodels.WorkflowStep{ID: "step2", WorkflowID: "wf1", Name: "Review", Position: 1}

	// A parked agent keeps its execution.
	agentManager := &mockAgentManager{
		getExecutionIDForSessionFunc: func(context.Context, string) (string, error) { return "exec1", nil },
	}
	service := createTestServiceWithAgent(repo, stepGetter, newMockTaskRepo(), agentManager)
	service.executor = executor.NewExecutor(agentManager, repo, testLogger(), executor.ExecutorConfig{})
	// The wiring the backend uses: the step getter brings the workflow engine.
	service.SetWorkflowStepGetter(stepGetter)
	service.SetVoiceCalls(calls)
	return service, agentManager
}

func voiceCallSession(t *testing.T, service *Service) *models.TaskSession {
	t.Helper()
	session, err := service.repo.GetTaskSession(context.Background(), "s1")
	require.NoError(t, err)
	return session
}

func queueVoiceCallMessage(t *testing.T, service *Service, text string) {
	t.Helper()
	_, err := service.messageQueue.QueueMessage(context.Background(), "s1", "t1", text, "", "test", false, nil)
	require.NoError(t, err)
}

func TestAReadyCallSettlesTheSessionWithoutCompletingAStep(t *testing.T) {
	service, _ := voiceCallFixture(t, &fakeVoiceCalls{onCall: true, settleOnly: true})

	service.handleAgentReady(context.Background(), watcher.AgentEventData{TaskID: "t1", SessionID: "s1"})

	require.Equal(t, models.TaskSessionStateWaitingForInput, voiceCallSession(t, service).State)
	task, err := service.repo.GetTask(context.Background(), "t1")
	require.NoError(t, err)
	require.Equal(t, "step1", task.WorkflowStepID)
}

func TestMessagesQueuedDuringACallAreTypedIntoIt(t *testing.T) {
	calls := &fakeVoiceCalls{onCall: true, settleOnly: true}
	service, agentManager := voiceCallFixture(t, calls)
	queueVoiceCallMessage(t, service, "first")

	service.handleAgentReady(context.Background(), watcher.AgentEventData{TaskID: "t1", SessionID: "s1"})

	require.Eventually(t, func() bool { return len(calls.typedText()) == 1 }, 5*time.Second, 10*time.Millisecond)
	require.Contains(t, calls.typedText()[0], "first")
	require.Empty(t, agentManager.capturedPrompts)
}

func TestAWaitingCallStartsBeforeQueuedMessagesAreSent(t *testing.T) {
	calls := &fakeVoiceCalls{waiting: true}
	service, agentManager := voiceCallFixture(t, calls)
	queueVoiceCallMessage(t, service, "after the call starts")
	stepGetter, ok := service.workflowStepGetter.(*mockStepGetter)
	require.True(t, ok)
	stepGetter.steps["step1"].Events = wfmodels.StepEvents{}

	service.handleAgentReady(context.Background(), watcher.AgentEventData{TaskID: "t1", SessionID: "s1"})

	require.Equal(t, []string{"s1"}, calls.started)
	require.Equal(t, 1, service.messageQueue.GetStatus(context.Background(), "s1").Count)
	require.Empty(t, agentManager.capturedPrompts)
}

func TestAWaitingCallOutlivesTheStepMoveAtTheTurnsEnd(t *testing.T) {
	for _, tc := range []struct {
		name      string
		nextStep  wfmodels.StepEvents
		wantStart []string
	}{
		{name: "the next step starts no turn, so the call starts", wantStart: []string{"s1"}},
		{name: "the next step starts a turn, so the call keeps waiting", nextStep: wfmodels.StepEvents{
			OnEnter: []wfmodels.OnEnterAction{{Type: wfmodels.OnEnterAutoStartAgent}},
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := &fakeVoiceCalls{waiting: true}
			service, _ := voiceCallFixture(t, calls)
			stepGetter, ok := service.workflowStepGetter.(*mockStepGetter)
			require.True(t, ok)
			stepGetter.steps["step2"].Events = tc.nextStep

			service.handleAgentReady(context.Background(), watcher.AgentEventData{TaskID: "t1", SessionID: "s1"})

			task, err := service.repo.GetTask(context.Background(), "t1")
			require.NoError(t, err)
			require.Equal(t, "step2", task.WorkflowStepID)
			require.Equal(t, tc.wantStart, calls.started)
			require.Empty(t, calls.cancelled)
		})
	}
}

func TestWhileOnACallStopAndIdleSuspensionLeaveTheAgentAlone(t *testing.T) {
	calls := &fakeVoiceCalls{onCall: true}
	service, agentManager := voiceCallFixture(t, calls)

	require.NoError(t, service.CancelAgent(context.Background(), "s1"))

	require.Equal(t, []string{"s1"}, calls.cancelled)
	require.Zero(t, agentManager.cancelAgentCalls.Load())
	require.True(t, service.sessionHasKnownIdleWork(context.Background(), "s1"))
}

func TestAnIdleRuntimeIsNotReclaimedDuringACall(t *testing.T) {
	ctx := context.Background()
	repo := setupTestRepo(t)
	seedIdleReaperRow(t, repo, "t1", "s1", models.TaskSessionStateWaitingForInput, models.ExecutorRunningStatusRunning)
	manager := newReclaimTrackingAgentManager(&mockAgentManager{isAgentRunning: false})
	service := createTestServiceWithAgent(repo, newMockStepGetter(), newMockTaskRepo(), manager)
	service.turnService = &inactiveTurnService{}
	service.SetVoiceCalls(&fakeVoiceCalls{onCall: true})

	require.NoError(t, service.reclaimIdleSession(ctx, "s1"))

	require.Empty(t, manager.calls)
}
