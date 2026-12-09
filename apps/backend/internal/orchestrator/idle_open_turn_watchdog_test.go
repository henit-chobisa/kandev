package orchestrator

import (
	"context"
	"testing"
	"time"

	"github.com/kandev/kandev/internal/task/models"
	wfmodels "github.com/kandev/kandev/internal/workflow/models"
)

// TestReclaimIdleOpenTurnsOnce covers the backend safety net for an
// agent-started delivery turn that the transport never terminated.
func TestReclaimIdleOpenTurnsOnce(t *testing.T) {
	const deliveryTurn = "agent-delivery-turn-stream-1:g1-4285"
	old := 5 * time.Minute
	tests := []struct {
		name         string
		turnID       string
		turnAge      time.Duration
		state        models.TaskSessionState
		signal       bool
		runningTool  bool
		promptBusy   bool
		wantClosed   bool
		wantState    models.TaskSessionState
		wantTaskStep string
	}{
		{
			name: "an idle delivery turn closes and applies the pending signal", turnID: deliveryTurn, turnAge: old,
			state: models.TaskSessionStateRunning, signal: true, wantClosed: true,
			wantState: models.TaskSessionStateWaitingForInput, wantTaskStep: "step2",
		},
		{
			name: "an idle delivery turn without a signal closes", turnID: deliveryTurn, turnAge: old,
			state: models.TaskSessionStateRunning, wantClosed: true,
			wantState: models.TaskSessionStateWaitingForInput, wantTaskStep: "step1",
		},
		{
			name: "an orphan turn on a waiting session closes", turnID: deliveryTurn, turnAge: old,
			state: models.TaskSessionStateWaitingForInput, wantClosed: true,
			wantState: models.TaskSessionStateWaitingForInput, wantTaskStep: "step1",
		},
		{
			name: "a turn active inside the threshold stays open", turnID: deliveryTurn, turnAge: 30 * time.Second,
			state: models.TaskSessionStateRunning, signal: true,
			wantState: models.TaskSessionStateRunning, wantTaskStep: "step1",
		},
		{
			name: "a running tool keeps the turn open", turnID: deliveryTurn, turnAge: old,
			state: models.TaskSessionStateRunning, runningTool: true,
			wantState: models.TaskSessionStateRunning, wantTaskStep: "step1",
		},
		{
			name: "a prompt in flight keeps the turn open", turnID: deliveryTurn, turnAge: old,
			state: models.TaskSessionStateRunning, promptBusy: true,
			wantState: models.TaskSessionStateRunning, wantTaskStep: "step1",
		},
		{
			name: "an agent-started turn with a plain id closes", turnID: "49b0373d-de6b-40cc-aed1-d2147f2becbb", turnAge: old,
			state: models.TaskSessionStateRunning, wantClosed: true,
			wantState: models.TaskSessionStateWaitingForInput, wantTaskStep: "step1",
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			repo := setupTestRepo(t)
			seedSession(t, repo, "t1", "s1", "step1")
			stepGetter := newMockStepGetter()
			stepGetter.steps["step1"] = &wfmodels.WorkflowStep{
				ID: "step1", WorkflowID: "wf1", Name: "Step 1", Position: 0,
				AutoAdvanceRequiresSignal: true,
				Events: wfmodels.StepEvents{OnTurnComplete: []wfmodels.OnTurnCompleteAction{
					{Type: wfmodels.OnTurnCompleteMoveToNext},
				}},
			}
			stepGetter.steps["step2"] = &wfmodels.WorkflowStep{ID: "step2", WorkflowID: "wf1", Name: "Step 2", Position: 1}
			agent := &mockAgentManager{releaseIdleAgentStartedTurnFunc: func(string) (bool, error) {
				return !tc.promptBusy, nil
			}}
			svc := createTestServiceWithAgent(repo, stepGetter, newMockTaskRepo(), agent)
			svc.turnService = &repoTurnService{repo: repo}

			if tc.state != models.TaskSessionStateRunning {
				if err := repo.UpdateTaskSessionState(ctx, "s1", tc.state, ""); err != nil {
					t.Fatalf("seed state: %v", err)
				}
			}
			startedAt := time.Now().UTC().Add(-tc.turnAge)
			if err := repo.CreateTurn(ctx, &models.Turn{ID: tc.turnID, TaskID: "t1", TaskSessionID: "s1", StartedAt: startedAt}); err != nil {
				t.Fatalf("seed turn: %v", err)
			}
			if tc.runningTool {
				if err := repo.CreateMessage(ctx, &models.Message{
					TaskID: "t1", TaskSessionID: "s1", TurnID: tc.turnID, AuthorType: models.MessageAuthorAgent,
					Type: models.MessageTypeToolCall, CreatedAt: startedAt,
					Metadata: map[string]interface{}{"tool_call_id": "tc-1", "status": "running"},
				}); err != nil {
					t.Fatalf("seed tool: %v", err)
				}
			}
			if tc.signal {
				signal := models.PendingStepCompletionSignal{
					StepID: "step1", Source: models.StepCompletionSourceAgent, Summary: "done",
					SignaledAt: time.Now().UTC().Add(-3 * time.Minute),
				}
				signal.WorkflowStepTransitionID = signalEntryForSession(t, repo, "s1")
				if err := repo.SetSessionMetadataKey(ctx, "s1", models.SessionMetaKeyPendingStepCompletion, signal); err != nil {
					t.Fatalf("seed signal: %v", err)
				}
			}

			svc.reclaimIdleOpenTurnsOnce(ctx)

			turn, err := repo.GetTurn(ctx, tc.turnID)
			if err != nil {
				t.Fatalf("get turn: %v", err)
			}
			if closed := turn.CompletedAt != nil; closed != tc.wantClosed {
				t.Fatalf("turn closed = %v, want %v", closed, tc.wantClosed)
			}
			session, err := repo.GetTaskSession(ctx, "s1")
			if err != nil {
				t.Fatalf("get session: %v", err)
			}
			if session.State != tc.wantState {
				t.Fatalf("session state = %q, want %q", session.State, tc.wantState)
			}
			task, err := repo.GetTask(ctx, "t1")
			if err != nil {
				t.Fatalf("get task: %v", err)
			}
			if task.WorkflowStepID != tc.wantTaskStep {
				t.Fatalf("task step = %q, want %q", task.WorkflowStepID, tc.wantTaskStep)
			}
		})
	}
}
