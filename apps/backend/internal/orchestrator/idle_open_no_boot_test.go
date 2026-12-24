package orchestrator

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/kandev/kandev/internal/orchestrator/messagequeue"
	"github.com/kandev/kandev/internal/task/models"
)

// Opening or focusing an idle session must only read it. The agent boots when a
// message is sent, or when mail is already queued for the session.
func TestPassiveLaunchResponseDoesNotBootIdleSessionWithoutWork(t *testing.T) {
	for _, tc := range []struct {
		name       string
		source     LaunchActivationSource
		queueMail  bool
		wantReason string
	}{
		{name: "open of an idle session with no work is suppressed", source: LaunchActivationSourceSessionOpen, wantReason: activationReasonIdleNoWork},
		{name: "focus of an idle session with no work is suppressed", source: LaunchActivationSourceSessionFocus, wantReason: activationReasonIdleNoWork},
		{name: "open of an idle session with queued mail still resumes", source: LaunchActivationSourceSessionOpen, queueMail: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			repo := setupTestRepo(t)
			svc := createTestServiceWithAgent(repo, newMockStepGetter(), newMockTaskRepo(), &mockAgentManager{})
			seedTaskAndSession(t, repo, "task1", "session1", models.TaskSessionStateWaitingForInput)
			if tc.queueMail {
				_, err := svc.messageQueue.QueueMessage(ctx, "session1", "task1", "mail", "", messagequeue.QueuedByUser, false, nil)
				require.NoError(t, err)
			}
			response := svc.passiveLaunchResponse(ctx, &LaunchSessionRequest{
				TaskID: "task1", SessionID: "session1", Intent: IntentResume, ActivationSource: tc.source,
			}, IntentResume)
			if tc.wantReason == "" {
				require.Nil(t, response)
				return
			}
			require.NotNil(t, response)
			require.Equal(t, activationDispositionSuppressed, response.ActivationDisposition)
			require.Equal(t, tc.wantReason, response.ActivationReason)
		})
	}
}
