package orchestrator

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/kandev/kandev/internal/agentctl/journal"
	"github.com/kandev/kandev/internal/task/models"
)

func TestTranscriptProvenRestartRecovery(t *testing.T) {
	cases := []struct {
		name         string
		transcript   string
		wantResolved bool
	}{
		{name: "prompt is in Claude's transcript", transcript: userLine("original prompt", time.Hour), wantResolved: true},
		{name: "same words were sent before the interrupted prompt", transcript: userLine("original prompt", -time.Hour)},
		{name: "transcript holds other words", transcript: userLine("something else", time.Hour)},
		{name: "no transcript for the conversation"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			service, repo, _, session, _ := newSilentRestoreEligibilityFixture(t, "native-conversation", "transcript")
			payload := []byte(`{"text":"original prompt"}`)
			_, err := repo.DB().ExecContext(ctx, `UPDATE agent_delivery_submissions SET payload_hash = ?, payload = ?`,
				journal.SubmissionHash(payload), payload)
			require.NoError(t, err)
			service.claudeProjectsDir = t.TempDir()
			if tc.transcript != "" {
				project := filepath.Join(service.claudeProjectsDir, "-work-tree")
				require.NoError(t, os.MkdirAll(project, 0o755))
				require.NoError(t, os.WriteFile(filepath.Join(project, "native-conversation.jsonl"), []byte(tc.transcript), 0o600))
			}
			inputs, err := service.loadSilentRestoreInputs(ctx, models.SilentRestoreCandidate{
				TaskID: session.TaskID, SessionID: session.ID, WorkspaceID: "ws1"})
			require.NoError(t, err)
			require.NotNil(t, inputs)

			resolved, err := service.finishTranscriptProvenRestartRecovery(ctx, inputs)

			require.NoError(t, err)
			require.Equal(t, tc.wantResolved, resolved)
			open, err := repo.ListOpenSessionRecoveryBlocks(ctx, session.ID, session.QueueIncarnationID, 1)
			require.NoError(t, err)
			require.Equal(t, !tc.wantResolved, len(open) == 1, "the block must clear exactly when the transcript proves the prompt")
		})
	}
}

// userLine is one line of Claude's transcript: a user message sent offset
// from now.
func userLine(text string, offset time.Duration) string {
	return fmt.Sprintf(`{"type":"user","timestamp":%q,"message":{"role":"user","content":%q}}`+"\n",
		time.Now().Add(offset).UTC().Format(time.RFC3339Nano), text)
}
