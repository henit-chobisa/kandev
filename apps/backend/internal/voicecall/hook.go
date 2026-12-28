package voicecall

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"time"

	"github.com/kandev/kandev/internal/agentctl/types"
	"github.com/kandev/kandev/internal/mcp/profile"
)

const (
	maxHookBody        = 4 << 20
	hookAnswerDeadline = time.Second * 5
)

type hookRequest struct {
	ToolName  string                 `json:"tool_name"`
	ToolInput map[string]interface{} `json:"tool_input"`
}

type hookDecision struct {
	Behavior string `json:"behavior"`
	Message  string `json:"message,omitempty"`
}

// ServeHTTP answers the hidden Claude's PermissionRequest hook. The call's
// secret, known only to that process, is the authentication.
func (s *Service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	c := s.current()
	secret := r.Header.Get(hookSecretHeader)
	if c == nil || subtle.ConstantTimeCompare([]byte(secret), []byte(c.secret)) != 1 {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	var request hookRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxHookBody)).Decode(&request); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	writeDecision(w, s.decide(r.Context(), c, request))
}

// decide allows what the profile or Kandev itself already allows and asks the
// owner about the rest.
func (s *Service) decide(ctx context.Context, c *call, request hookRequest) answer {
	var requestID string
	var replies chan answer
	auto := false
	asked := c.do(ctx, func() {
		if c.launch.AutoApprove || isKandevTool(request.ToolName) {
			auto = true
			return
		}
		requestID, replies = c.askApproval(request.ToolName, toolText(request.ToolName, request.ToolInput))
	})
	switch {
	case !asked:
		return answer{behavior: behaviorDeny, message: denyCallEnded}
	case auto:
		return answer{behavior: behaviorAllow}
	}
	timeout := time.NewTimer(s.timings.approval)
	defer timeout.Stop()
	select {
	case reply := <-replies:
		return reply
	case <-timeout.C:
	case <-ctx.Done():
	}
	// Nobody answered: record the denial, unless an answer just arrived.
	lateCtx, cancel := context.WithTimeout(context.Background(), hookAnswerDeadline)
	defer cancel()
	c.do(lateCtx, func() { c.resolveApproval(requestID, behaviorDeny, denyNoAnswer) })
	select {
	case reply := <-replies:
		return reply
	default:
		return answer{behavior: behaviorDeny, message: denyNoAnswer}
	}
}

// isKandevTool reports whether the tool comes from one of Kandev's own tool
// servers. Users cannot register a server under those names.
func isKandevTool(name string) bool {
	server, _, ok := types.ParseQualifiedMCPToolName(name)
	return ok && profile.BuiltinPackageForRuntimeName(server) != ""
}

func writeDecision(w http.ResponseWriter, reply answer) {
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]interface{}{
		"hookSpecificOutput": map[string]interface{}{
			"hookEventName": hookEventName,
			"decision":      hookDecision{Behavior: reply.behavior, Message: reply.message},
		},
	})
}
