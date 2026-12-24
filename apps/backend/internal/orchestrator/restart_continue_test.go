package orchestrator

import (
	"context"
	"testing"
	"time"

	"github.com/kandev/kandev/internal/task/models"
	wfmodels "github.com/kandev/kandev/internal/workflow/models"
)

func TestContinueCutOffSessions(t *testing.T) {
	cases := []struct {
		name          string
		cutAgo        time.Duration
		noMarker      bool
		stepRunsAgent bool
		openQuestion  bool
		sweeps        int
		wantMessages  int
	}{
		{name: "cut session is continued", cutAgo: time.Minute, stepRunsAgent: true, sweeps: 1, wantMessages: 1},
		{name: "a second sweep sends nothing more", cutAgo: time.Minute, stepRunsAgent: true, sweeps: 3, wantMessages: 1},
		{name: "session that was not cut", noMarker: true, stepRunsAgent: true, sweeps: 1},
		{name: "session waiting on the owner's question", cutAgo: time.Minute, stepRunsAgent: true, openQuestion: true, sweeps: 1},
		{name: "card parked in a step the owner works", cutAgo: time.Minute, sweeps: 1},
		{name: "cut older than a day", cutAgo: 25 * time.Hour, stepRunsAgent: true, sweeps: 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			repo := setupTestRepo(t)
			seedSession(t, repo, "task-1", "session-1", "step-1")
			session, err := repo.GetTaskSession(ctx, "session-1")
			requireNoError(t, err)
			session.State = models.TaskSessionStateWaitingForInput
			requireNoError(t, repo.UpdateTaskSession(ctx, session))
			if !tc.noMarker {
				marker := models.InterruptedSessionMarker{
					IncarnationID: session.QueueIncarnationID, Token: "cut-1",
					InterruptedAt: time.Now().Add(-tc.cutAgo).UTC().Format(time.RFC3339Nano),
				}
				_, err := repo.SetTaskInterruptedSessionIfNotArchived(ctx, "task-1", "session-1", marker)
				requireNoError(t, err)
			}
			if tc.openQuestion {
				seedOpenQuestion(t, repo)
			}

			steps := newMockStepGetter()
			step := &wfmodels.WorkflowStep{ID: "step-1", WorkflowID: "wf1"}
			if tc.stepRunsAgent {
				step.Events.OnEnter = []wfmodels.OnEnterAction{{Type: wfmodels.OnEnterAutoStartAgent}}
			}
			steps.steps["step-1"] = step
			steps.steps["step-2"] = &wfmodels.WorkflowStep{ID: "step-2", WorkflowID: "wf1", Position: 1}
			svc := createEngineService(t, repo, steps, &mockAgentManager{repoForExecutionLookup: repo})
			var sent []string
			svc.SetChildEndedMessenger(func(_ context.Context, _ string, session *models.TaskSession, prompt string, metadata map[string]interface{}) error {
				if metadata[MetaKeyRestartContinueNotice] != true {
					t.Fatalf("metadata = %+v, want the restart-continue marker", metadata)
				}
				sent = append(sent, session.ID)
				return nil
			})

			for i := 0; i < tc.sweeps; i++ {
				svc.continueCutOffSessions(ctx)
			}

			if len(sent) != tc.wantMessages {
				t.Fatalf("continue messages = %d, want %d", len(sent), tc.wantMessages)
			}
		})
	}
}

func seedOpenQuestion(t *testing.T, repo interface {
	CreateTurn(context.Context, *models.Turn) error
	CreateMessage(context.Context, *models.Message) error
}) {
	t.Helper()
	ctx := context.Background()
	now := time.Now().UTC()
	requireNoError(t, repo.CreateTurn(ctx, &models.Turn{ID: "turn-1", TaskSessionID: "session-1", TaskID: "task-1", StartedAt: now}))
	requireNoError(t, repo.CreateMessage(ctx, &models.Message{
		ID: "question-1", TaskSessionID: "session-1", TaskID: "task-1", TurnID: "turn-1",
		AuthorType: models.MessageAuthorAgent, Type: "clarification_request", Content: "Which approach?", CreatedAt: now,
		Metadata: map[string]interface{}{"pending_id": "pending-1", "question_id": "q1", "status": "pending"},
	}))
}
