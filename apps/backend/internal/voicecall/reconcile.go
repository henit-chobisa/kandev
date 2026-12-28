package voicecall

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"time"

	"github.com/kandev/kandev/internal/task/models"
)

const reconcileWindow = 24 * time.Hour

// Reconcile closes what a previous run of the backend left behind: hidden
// Claude processes, their folders and messages still shown as on a call.
func (s *Service) Reconcile(ctx context.Context) error {
	if _, err := os.Stat(s.callsDir()); err == nil {
		// Only our hidden Claude carries this folder on its command line.
		_ = exec.CommandContext(ctx, "pkill", "-f", regexp.QuoteMeta(s.callsDir()+string(os.PathSeparator))).Run()
		if err := os.RemoveAll(s.callsDir()); err != nil {
			return fmt.Errorf("remove old voice call folders: %w", err)
		}
	}
	messages, err := s.deps.Messages.ListMessagesByTypeSince(ctx, models.MessageTypeVoiceCall, time.Now().Add(-reconcileWindow))
	if err != nil {
		return fmt.Errorf("list voice call messages: %w", err)
	}
	for _, message := range messages {
		if err := s.closeLeftover(ctx, message); err != nil {
			s.logError("failed to close an interrupted voice call", message.TaskSessionID, err)
		}
	}
	return nil
}

func (s *Service) closeLeftover(ctx context.Context, message *models.Message) error {
	data, err := json.Marshal(message.Metadata[recordMetadataKey])
	if err != nil {
		return err
	}
	var rec record
	if err := json.Unmarshal(data, &rec); err != nil {
		return err
	}
	if rec.CallID == "" || rec.State == stateEnded {
		return nil
	}
	now := time.Now().UTC()
	rec.State, rec.EndedAt, rec.TurnRunning, rec.EndText = stateEnded, &now, false, endTextRestarted
	for i := range rec.Entries {
		if rec.Entries[i].Who == whoApproval && rec.Entries[i].Decision == "" {
			rec.Entries[i].Decision, rec.Entries[i].Note = behaviorDeny, denyCallEnded
		}
	}
	message.Metadata = rec.metadata()
	return s.deps.Messages.UpdateMessage(ctx, message)
}
