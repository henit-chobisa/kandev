package voicecall

import (
	"context"
	"fmt"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/kandev/kandev/internal/task/models"
	taskservice "github.com/kandev/kandev/internal/task/service"
)

// The states of a call, as stored in the message metadata.
const (
	stateWaiting    = "waiting"
	stateConnecting = "connecting"
	stateLive       = "live"
	stateFinishing  = "finishing"
	stateEnding     = "ending"
	stateEnded      = "ended"
)

// Who said a line in the call.
const (
	whoYou      = "you"
	whoClaude   = "claude"
	whoAgent    = "agent"
	whoTool     = "tool"
	whoApproval = "approval"
)

const (
	recordMetadataKey = "voice_call"
	maxToolTextRunes  = 200
)

type entry struct {
	Seq       int       `json:"seq"`
	Who       string    `json:"who"`
	Text      string    `json:"text"`
	At        time.Time `json:"at"`
	RequestID string    `json:"request_id,omitempty"`
	Decision  string    `json:"decision,omitempty"`
	// Tool names the tool an approval is for.
	Tool string `json:"tool,omitempty"`
	// Note says why a request was denied when the owner did not click Deny.
	Note string `json:"note,omitempty"`
}

// record is the one updated-in-place message that shows a call.
type record struct {
	CallID      string     `json:"call_id"`
	State       string     `json:"state"`
	Muted       bool       `json:"muted"`
	TurnRunning bool       `json:"turn_running"`
	StartedAt   time.Time  `json:"started_at"`
	EndedAt     *time.Time `json:"ended_at,omitempty"`
	Problem     string     `json:"problem,omitempty"`
	ProblemText string     `json:"problem_text,omitempty"`
	EndText     string     `json:"end_text,omitempty"`
	Entries     []entry    `json:"entries"`
}

func (r *record) add(who, text string) *entry {
	seq := 1
	if n := len(r.Entries); n > 0 {
		seq = r.Entries[n-1].Seq + 1
	}
	r.Entries = append(r.Entries, entry{Seq: seq, Who: who, Text: text, At: time.Now().UTC()})
	return &r.Entries[len(r.Entries)-1]
}

func (r *record) has(who string) bool {
	return slices.ContainsFunc(r.Entries, func(e entry) bool { return e.Who == who })
}

func (r *record) metadata() map[string]interface{} {
	entries := make([]entry, len(r.Entries))
	copy(entries, r.Entries)
	snapshot := *r
	snapshot.Entries = entries
	return map[string]interface{}{recordMetadataKey: snapshot}
}

func recordMessageID(callID string) string {
	return uuid.NewSHA1(uuid.NameSpaceOID, []byte(recordMetadataKey+":"+callID)).String()
}

// Messages is the slice of the task service that stores a call's message.
type Messages interface {
	CreateMessageWithID(ctx context.Context, id string, req *taskservice.CreateMessageRequest) (*models.Message, error)
	GetMessage(ctx context.Context, id string) (*models.Message, error)
	UpdateMessage(ctx context.Context, message *models.Message) error
	ListMessagesByTypeSince(ctx context.Context, messageType models.MessageType, since time.Time) ([]*models.Message, error)
}

func createRecord(ctx context.Context, messages Messages, taskID, sessionID string, r *record) error {
	_, err := messages.CreateMessageWithID(ctx, recordMessageID(r.CallID), &taskservice.CreateMessageRequest{
		TaskID:        taskID,
		TaskSessionID: sessionID,
		CompletedTurn: true,
		Content:       "Call with Claude",
		AuthorType:    string(models.MessageAuthorAgent),
		Type:          string(models.MessageTypeVoiceCall),
		Metadata:      r.metadata(),
	})
	if err != nil {
		return fmt.Errorf("create voice call message: %w", err)
	}
	return nil
}

func saveRecord(ctx context.Context, messages Messages, r *record) error {
	message, err := messages.GetMessage(ctx, recordMessageID(r.CallID))
	if err != nil {
		return fmt.Errorf("load voice call message: %w", err)
	}
	message.Metadata = r.metadata()
	if err := messages.UpdateMessage(ctx, message); err != nil {
		return fmt.Errorf("update voice call message: %w", err)
	}
	return nil
}
