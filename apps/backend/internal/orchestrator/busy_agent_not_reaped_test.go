package orchestrator

import (
	"context"
	"testing"
	"time"

	"github.com/kandev/kandev/internal/orchestrator/executor"
	"github.com/kandev/kandev/internal/task/models"
	v1 "github.com/kandev/kandev/pkg/api/v1"
)

// A live agent in the middle of a turn is busy, not stuck: a message for it
// must never reap the process (which cancels the turn and any open question).
// A live agent that is not mid-turn and not prompt-ready is a zombie and is
// still reaped (TestResumeTaskSession_ReapsPromptDeadExecutionAndRelaunches).
func TestEnsureSessionRunning_BusyAliveAgentIsNotReaped(t *testing.T) {
	cases := []struct {
		name         string
		state        models.TaskSessionState
		generating   bool
		wantStopCall bool
	}{
		{"running and generating is left alone", models.TaskSessionStateRunning, true, false},
		{"idle zombie is still reaped", models.TaskSessionStateWaitingForInput, false, true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			oldTimeout, oldInterval := agentPromptReadyTimeout, agentPromptReadyInterval
			agentPromptReadyTimeout = 20 * time.Millisecond
			agentPromptReadyInterval = time.Millisecond
			t.Cleanup(func() { agentPromptReadyTimeout, agentPromptReadyInterval = oldTimeout, oldInterval })

			ctx := context.Background()
			repo := setupTestRepo(t)
			seedTaskAndSession(t, repo, "task1", "session1", tc.state)
			now := time.Now().UTC()
			if err := repo.UpsertExecutorRunning(ctx, &models.ExecutorRunning{
				ID: "er1", SessionID: "session1", TaskID: "task1", AgentExecutionID: "exec-1",
				Status: "running", Resumable: true, ResumeToken: "tok", CreatedAt: now, UpdatedAt: now,
			}); err != nil {
				t.Fatalf("seed executor running: %v", err)
			}
			agentMgr := &mockAgentManager{
				repoForExecutionLookup:  repo,
				isAgentRunningFn:        func(context.Context, string) bool { return true },
				isAgentReadyFn:          func(context.Context, string) bool { return false },
				stopAgentWithReasonFunc: func(context.Context, string, string, bool) error { return nil },
			}
			taskRepo := newMockTaskRepo()
			taskRepo.tasks["task1"] = &v1.Task{ID: "task1", Title: "T", State: v1.TaskStateInProgress}
			svc := createTestServiceWithAgent(repo, newMockStepGetter(), taskRepo, agentMgr)
			svc.executor = withTestExecutorActor(executor.NewExecutor(agentMgr, repo, testLogger(), executor.ExecutorConfig{}))
			if tc.generating {
				svc.markForegroundGenerating("session1", "exec-1")
			}
			session, err := repo.GetTaskSession(ctx, "session1")
			if err != nil {
				t.Fatalf("load session: %v", err)
			}

			_, ready, _ := svc.prepareExistingSessionForResume(ctx, "session1", session, false)

			agentMgr.mu.Lock()
			stops := len(agentMgr.stopAgentWithReasonArgs)
			agentMgr.mu.Unlock()
			if tc.wantStopCall && stops == 0 {
				t.Fatalf("zombie was not reaped")
			}
			if !tc.wantStopCall {
				if stops != 0 {
					t.Fatalf("busy agent was reaped (%d stop calls)", stops)
				}
				if !ready {
					t.Fatalf("busy agent must be reported as running so the message is queued or steered into it")
				}
			}
		})
	}
}
