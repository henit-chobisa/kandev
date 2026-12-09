package lifecycle

import (
	"context"

	v1 "github.com/kandev/kandev/pkg/api/v1"
)

// ReleaseIdleAgentStartedTurn returns an execution that a wakeup-driven
// (agent-started) turn flipped to Running back to Ready, for the orchestrator's
// idle-open-turn watchdog. It reports false, and changes nothing, while a
// prompt is in flight: that turn belongs to the prompt and settles through its
// own terminal. A session with no execution reports true; nothing live is left
// to protect.
func (m *Manager) ReleaseIdleAgentStartedTurn(_ context.Context, sessionID string) (bool, error) {
	execution, exists := m.executionStore.GetBySessionID(sessionID)
	if !exists {
		return true, nil
	}
	execution.promptLifecycleMu.Lock()
	defer execution.promptLifecycleMu.Unlock()
	if cursorMCPRecoverySessionBusyLocked(execution) {
		return false, nil
	}
	if execution.Status != v1.AgentStatusRunning {
		return true, nil
	}
	if err := m.UpdateStatus(execution.ID, v1.AgentStatusReady); err != nil {
		return false, err
	}
	return true, nil
}
