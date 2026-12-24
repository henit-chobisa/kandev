package orchestrator

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/kandev/kandev/internal/orchestrator/executor"
	"github.com/kandev/kandev/internal/task/models"
)

func TestAutomaticRestartsStopAfterThreeInTenMinutes(t *testing.T) {
	ctx := context.Background()
	svc := newSeam4TestService(t, "budget-task", "budget-session")
	diesAndRestarts := func() error {
		require.NoError(t, svc.repo.UpdateTaskSessionState(ctx, "budget-session", models.TaskSessionStateCancelled, ""))
		_, err := svc.ResumeTaskSessionWithOptions(ctx, "budget-task", "budget-session", executor.ResumeOptions{Origin: "automatic"})
		return err
	}

	for restart := 1; restart <= restartBudgetLimit; restart++ {
		require.NoError(t, diesAndRestarts(), "restart %d is within budget", restart)
	}
	require.ErrorContains(t, diesAndRestarts(), "3 times in 10 minutes", "the restart over budget must be refused")
	require.ErrorContains(t, diesAndRestarts(), "3 times in 10 minutes", "a dead session stays dead until a person resumes it")
}
