package acp

import (
	"context"
	"encoding/json"
	"time"

	v1 "github.com/kandev/kandev/pkg/api/v1"
	"go.uber.org/zap"
)

// deliverNextMethod is the extension request of the forked Claude bridge
// (github.com/henit-chobisa/claude-agent-acp) that hands a person's message to
// a running turn at SDK priority "next": the model reads it right after the
// current tool calls finish, inside the same turn. The turn is never cut.
const deliverNextMethod = "_kandev/deliver_next"

// deliverNextTimeout bounds the extension call. The bridge answers at once; a
// slow answer means the bridge is wedged and the steer falls back.
const deliverNextTimeout = 5 * time.Second

// agentAdvertisesDeliverNext reports whether the initialize response's
// top-level `_meta` carries `kandev.deliverNext: true`. Every malformed shape
// fails closed to false.
func agentAdvertisesDeliverNext(meta map[string]any) bool {
	kandev, _ := meta["kandev"].(map[string]any)
	ok, _ := kandev["deliverNext"].(bool)
	return ok
}

func (a *Adapter) supportsDeliverNext() bool {
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.deliverNext
}

// tryDeliverNext sends the message with `_kandev/deliver_next` and reports
// whether the bridge pushed it into the running turn. False means the caller
// must deliver the message another way: the bridge lacks the extension, no turn
// is running (reply `delivered: false`), the call failed, or reserved resume
// context must be prepended by a normal prompt.
func (a *Adapter) tryDeliverNext(
	ctx context.Context,
	message string,
	attachments []v1.MessageAttachment,
	promptGeneration uint64,
) bool {
	if promptGeneration == 0 || !a.supportsDeliverNext() || ctx.Err() != nil {
		return false
	}
	a.mu.RLock()
	conn := a.acpConn
	sessionID := a.sessionID
	closed := a.closed
	hasPendingContext := a.pendingContext != ""
	a.mu.RUnlock()
	if conn == nil || closed || sessionID == "" || hasPendingContext {
		return false
	}
	blocks, err := a.buildPromptContentBlocks(message, attachments)
	if err != nil {
		return false
	}
	callCtx, cancel := context.WithTimeout(ctx, deliverNextTimeout)
	defer cancel()
	raw, err := conn.CallExtension(callCtx, deliverNextMethod, map[string]any{
		"sessionId": sessionID,
		"prompt":    blocks,
	})
	if err != nil {
		a.logger.Warn("deliver_next failed; falling back to a prompt steer", zap.Error(err))
		return false
	}
	var reply struct {
		Delivered any `json:"delivered"`
	}
	if err := json.Unmarshal(raw, &reply); err != nil {
		return false
	}
	delivered, _ := reply.Delivered.(string)
	if delivered != "mid-turn" {
		a.logger.Info("deliver_next found no running turn; sending a normal prompt")
		return false
	}
	a.logger.Info("message delivered into the running turn", zap.String("session_id", sessionID))
	return true
}
