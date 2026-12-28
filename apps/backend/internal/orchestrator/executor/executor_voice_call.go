package executor

import (
	"context"
	"fmt"

	"github.com/kandev/kandev/internal/task/models"
	v1 "github.com/kandev/kandev/pkg/api/v1"
)

// stopReasonVoiceCall marks a prompt that was typed into a voice call.
const stopReasonVoiceCall = "voice_call"

// voiceCalls takes a session's prompts while a voice call holds it.
type voiceCalls interface {
	IsOnCall(sessionID string) bool
	TypeIntoCall(ctx context.Context, sessionID, text string) error
}

// SetVoiceCalls wires the voice call service into the prompt path.
func (e *Executor) SetVoiceCalls(calls voiceCalls) { e.voiceCalls = calls }

// promptVoiceCall types a prompt into the session's voice call, whose ACP agent
// is parked. Attachments travel as paths, as on a passthrough terminal.
func (e *Executor) promptVoiceCall(
	ctx context.Context, session *models.TaskSession, prompt string, attachments []v1.MessageAttachment,
	beforeAdmission func(context.Context, string, []v1.MessageAttachment) error, onDispatched func(),
) (*PromptResult, error) {
	text, err := e.buildPassthroughPromptWithAttachments(ctx, session, prompt, attachments)
	if err != nil {
		return nil, err
	}
	if beforeAdmission != nil {
		if err := beforeAdmission(ctx, prompt, attachments); err != nil {
			return nil, err
		}
	}
	if err := e.voiceCalls.TypeIntoCall(ctx, session.ID, text); err != nil {
		return nil, fmt.Errorf("type into voice call: %w", err)
	}
	if onDispatched != nil {
		onDispatched()
	}
	return &PromptResult{StopReason: stopReasonVoiceCall}, nil
}
