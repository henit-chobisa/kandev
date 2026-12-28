package voicecall

import "github.com/google/uuid"

// The behaviors of a permission answer.
const (
	behaviorAllow = "allow"
	behaviorDeny  = "deny"
)

const (
	denyByOwner   = "Denied in Kandev"
	denyCallEnded = "Call ended before an answer"
	denyNoAnswer  = "No answer in Kandev"
)

type answer struct{ behavior, message string }

// askApproval shows a permission request in the call and returns where its
// answer will arrive.
func (c *call) askApproval(tool, text string) (string, chan answer) {
	if n := len(c.rec.Entries); n > 0 && c.rec.Entries[n-1].Who == whoTool && c.rec.Entries[n-1].Text == text {
		c.rec.Entries = c.rec.Entries[:n-1]
	}
	requestID := uuid.NewString()
	asked := c.rec.add(whoApproval, text)
	asked.RequestID, asked.Tool = requestID, tool
	replies := make(chan answer, 1)
	c.approvals[requestID] = replies
	c.dirty = true
	c.flush(true)
	return requestID, replies
}

// resolveApproval answers a request once; later answers change nothing.
func (c *call) resolveApproval(requestID, behavior, message string) bool {
	replies, ok := c.approvals[requestID]
	if !ok {
		return false
	}
	delete(c.approvals, requestID)
	for i := range c.rec.Entries {
		if c.rec.Entries[i].RequestID == requestID {
			c.rec.Entries[i].Decision = behavior
			if behavior == behaviorDeny && message != denyByOwner {
				c.rec.Entries[i].Note = message
			}
		}
	}
	replies <- answer{behavior: behavior, message: message}
	c.dirty = true
	c.flush(true)
	return true
}

func (c *call) denyApprovals(message string) {
	for requestID := range c.approvals {
		c.resolveApproval(requestID, behaviorDeny, message)
	}
}
