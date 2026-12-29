package lifecycle

import (
	"context"
	"errors"
	"fmt"
	"os/exec"
	"slices"
	"strings"

	"github.com/kandev/kandev/internal/agent/agents"
	"github.com/kandev/kandev/internal/agent/remoteauth"
	"github.com/kandev/kandev/internal/agentctl/llmproxy"
	agentruntime "github.com/kandev/kandev/internal/agentruntime"
	v1 "github.com/kandev/kandev/pkg/api/v1"
	"go.uber.org/zap"
)

// A voice call runs the session's own Claude Code in a hidden terminal on the
// same native session, because Claude Code's voice call exists only in its
// interactive TUI. While the call holds the session, its ACP agent is parked:
// stopped in place like a workspace rebind, with the agentctl instance, the
// task's shells and Kandev's MCP endpoints kept, and restored afterwards with
// session/load on the same id.

// The reasons a session cannot take a voice call. Each wraps
// ErrVoiceCallUnavailable and carries the sentence the owner reads.
var (
	ErrVoiceCallUnavailable = errors.New("voice call unavailable")
	ErrVoiceCallBusy        = fmt.Errorf("%w: the agent is busy", ErrVoiceCallUnavailable)
	ErrVoiceCallRemote      = fmt.Errorf("%w: calls work only for tasks running on this Mac", ErrVoiceCallUnavailable)
	ErrVoiceCallNotStarted  = fmt.Errorf("%w: start the task first", ErrVoiceCallUnavailable)
)

const voiceCallAgentID = "claude-acp"

// voiceCallEffort keeps thinking short: the person waits in silence. It comes
// after the profile's flags, so it wins there; the chat keeps its own effort.
var voiceCallEffort = []string{"--effort", "low"}

// voiceCallProcessSessionPrefix keeps the call's PTY out of the session's
// passthrough callbacks: lifecycle drops output and status for unknown sessions.
const voiceCallProcessSessionPrefix = "voicecall:"

// VoiceCallGuard lets the voice call service end a call before another door
// starts, stops or replaces the session's agent.
type VoiceCallGuard interface {
	// IsOnCall reports whether a call holds the session's agent.
	IsOnCall(sessionID string) bool
	// EndIfActive ends the session's call, holding or waiting. With
	// restoreAgent the parked agent is started again first.
	EndIfActive(ctx context.Context, sessionID, reason string, restoreAgent bool) error
	// Cancel is the session's Stop button while on a call.
	Cancel(ctx context.Context, sessionID string) error
}

// VoiceCallLaunch is everything the hidden terminal needs to run the session's
// Claude Code: the same native session, model, MCP servers and profile flags.
type VoiceCallLaunch struct {
	ExecutionID      string
	ProcessSessionID string
	ResumeID         string
	Argv             []string
	Env              map[string]string
	StripEnv         []string
	Cwd              string
	AutoApprove      bool
	ProfileSettings  []string // the profile's --settings values, merged by the caller
}

// SetVoiceCallGuard wires the voice call service into the lifecycle doors.
func (m *Manager) SetVoiceCallGuard(guard VoiceCallGuard) {
	m.voiceCallGuard = guard
}

func (m *Manager) isHeldByVoiceCall(sessionID string) bool {
	return m.voiceCallGuard != nil && m.voiceCallGuard.IsOnCall(sessionID)
}

// endVoiceCallBeforeAgentChange ends the session's voice call before a door
// changes the agent. The call's own park and unpark never pass through a door.
func (m *Manager) endVoiceCallBeforeAgentChange(ctx context.Context, sessionID, reason string) {
	m.endVoiceCall(ctx, sessionID, reason, false)
}

// endVoiceCallAndRestoreAgent is for doors that go on to use the agent.
func (m *Manager) endVoiceCallAndRestoreAgent(ctx context.Context, sessionID, reason string) {
	m.endVoiceCall(ctx, sessionID, reason, true)
}

func (m *Manager) endVoiceCall(ctx context.Context, sessionID, reason string, restoreAgent bool) {
	guard := m.voiceCallGuard
	if guard == nil || sessionID == "" {
		return
	}
	holding := guard.IsOnCall(sessionID)
	if err := guard.EndIfActive(ctx, sessionID, reason, restoreAgent); err != nil {
		m.logger.Warn("failed to end voice call before agent change",
			zap.String("session_id", sessionID), zap.Error(err))
		return
	}
	if !holding {
		return
	}
	// The parked agent counted as busy. The door that follows expects an idle one.
	if execution, ok := m.executionStore.GetBySessionID(sessionID); ok {
		m.executionStore.UpdateStatus(execution.ID, v1.AgentStatusReady)
	}
}

func (m *Manager) endVoiceCallBeforeExecutionChange(ctx context.Context, executionID, reason string) {
	if execution, ok := m.executionStore.Get(executionID); ok {
		m.endVoiceCallBeforeAgentChange(ctx, execution.SessionID, reason)
	}
}

// endVoiceCallBeforeStop ends the call before an agent stops. A shutdown keeps
// the agent for the next start, so it is restored first.
func (m *Manager) endVoiceCallBeforeStop(ctx context.Context, executionID, reason string) {
	execution, ok := m.executionStore.Get(executionID)
	if !ok {
		return
	}
	if reason == StopReasonBackendShutdown {
		m.endVoiceCallAndRestoreAgent(ctx, execution.SessionID, "Kandev closed during the call")
		return
	}
	m.endVoiceCallBeforeAgentChange(ctx, execution.SessionID, "the agent was stopped")
}

// PrepareVoiceCall builds the call's launch without touching the agent.
func (m *Manager) PrepareVoiceCall(ctx context.Context, sessionID string, callArgs []string) (*VoiceCallLaunch, error) {
	execution, ok := m.executionStore.GetBySessionID(sessionID)
	if !ok {
		return nil, ErrVoiceCallNotStarted
	}
	return m.buildVoiceCallLaunch(ctx, execution, callArgs)
}

// ParkForVoiceCall stops the session's idle ACP agent in place. The execution
// counts as busy until MarkVoiceCallIdle.
func (m *Manager) ParkForVoiceCall(ctx context.Context, sessionID string) error {
	execution, ok := m.executionStore.GetBySessionID(sessionID)
	if !ok {
		return ErrVoiceCallNotStarted
	}
	if err := m.stopAgentForVoiceCall(ctx, execution); err != nil {
		return err
	}
	m.connectPassthroughMCPStream(execution)
	return nil
}

// stopAgentForVoiceCall stops the ACP child the way a workspace rebind does:
// under the instance and prompt locks, with the expected disconnect fenced.
func (m *Manager) stopAgentForVoiceCall(ctx context.Context, execution *AgentExecution) error {
	execution.remoteInstanceLifecycleMu.Lock()
	defer execution.remoteInstanceLifecycleMu.Unlock()
	execution.promptLifecycleMu.Lock()
	promptLifecycleLocked := true
	defer func() {
		if promptLifecycleLocked {
			execution.promptLifecycleMu.Unlock()
		}
	}()
	if execution.Status != v1.AgentStatusReady {
		return ErrVoiceCallBusy
	}
	execution.Status = v1.AgentStatusStarting
	unexpectedDisconnect, err := m.stopWorkspaceRebindProcess(ctx, execution, &promptLifecycleLocked)
	if err != nil {
		if !unexpectedDisconnect {
			execution.Status = v1.AgentStatusReady
		}
		return fmt.Errorf("stop agent for voice call: %w", err)
	}
	execution.Status = v1.AgentStatusRunning
	return nil
}

// UnparkAfterVoiceCall starts the ACP child again in the same agentctl
// instance and loads the same native session, which now holds the call.
func (m *Manager) UnparkAfterVoiceCall(ctx context.Context, sessionID string) error {
	execution, ok := m.executionStore.GetBySessionID(sessionID)
	if !ok {
		return fmt.Errorf("%w: the agent is gone", ErrVoiceCallUnavailable)
	}
	err := m.restartParkedAgent(ctx, execution)
	if err != nil {
		message := "The agent could not come back after the voice call: " + err.Error()
		execution.setPromptTurnID("")
		// Off the call's goroutine: the failure's subscribers may end calls.
		go func() {
			if failErr := m.MarkCompleted(execution.ID, 1, message); failErr != nil {
				m.logger.Warn("failed to report the agent lost after a voice call", zap.Error(failErr))
			}
		}()
		return err
	}
	return nil
}

func (m *Manager) restartParkedAgent(ctx context.Context, execution *AgentExecution) error {
	execution.remoteInstanceLifecycleMu.Lock()
	defer execution.remoteInstanceLifecycleMu.Unlock()
	execution.promptLifecycleMu.Lock()
	defer execution.promptLifecycleMu.Unlock()
	client, releaseClient := execution.AcquireAgentCtlClient()
	if client == nil {
		releaseClient()
		return fmt.Errorf("agentctl client is unavailable")
	}
	execution.beginStartupAttemptWithID(execution.currentStartupAttemptID())
	client.CloseUpdatesStream()
	_, err := client.Start(ctx)
	releaseClient()
	if err != nil {
		return fmt.Errorf("restart agent after voice call: %w", err)
	}
	if err := m.restoreReboundACPSession(ctx, execution, execution.ACPSessionID); err != nil {
		return fmt.Errorf("load session after voice call: %w", err)
	}
	execution.Status = v1.AgentStatusRunning
	return nil
}

// MarkVoiceCallBusy records that the call cannot take input, so the next
// MarkVoiceCallIdle announces a finished turn. That turn is not the last ACP
// prompt's, so it gets its own prompt generation and no inherited turn id.
func (m *Manager) MarkVoiceCallBusy(sessionID string) error {
	execution, ok := m.executionStore.GetBySessionID(sessionID)
	if !ok {
		return ErrVoiceCallNotStarted
	}
	return m.executionStore.WithPromptLifecycleLock(execution.ID, func(current *AgentExecution) {
		current.promptGeneration++
		current.promptTurnID = ""
		current.Status = v1.AgentStatusRunning
	})
}

// MarkVoiceCallIdle publishes AgentReady, so the orchestrator settles the
// session and drains its message queue.
func (m *Manager) MarkVoiceCallIdle(sessionID string) error {
	execution, ok := m.executionStore.GetBySessionID(sessionID)
	if !ok {
		return ErrVoiceCallNotStarted
	}
	// The park leaves the last ACP prompt's turn id behind; the orchestrator
	// drops a ready event that names a turn which is no longer active.
	execution.setPromptTurnID("")
	return m.MarkReady(execution.ID)
}

func (m *Manager) buildVoiceCallLaunch(ctx context.Context, execution *AgentExecution, callArgs []string) (*VoiceCallLaunch, error) {
	if execution.RuntimeName != agentruntime.RuntimeStandalone {
		return nil, ErrVoiceCallRemote
	}
	if execution.IsPassthrough || execution.ACPSessionID == "" {
		return nil, fmt.Errorf("%w: the session has no Claude conversation to resume", ErrVoiceCallUnavailable)
	}
	resolved, err := m.resolvePassthroughAgent(ctx, execution)
	if err != nil {
		return nil, err
	}
	hostCLI, ok := resolved.agentConfig.(agents.HostCLIAgent)
	if !ok || resolved.agentConfig.ID() != voiceCallAgentID {
		return nil, fmt.Errorf("%w: calls work only with Claude", ErrVoiceCallUnavailable)
	}
	claudePath, err := exec.LookPath(hostCLI.HostCLI().Executable)
	if err != nil {
		return nil, fmt.Errorf("%w: Claude Code is not installed on this Mac", ErrVoiceCallUnavailable)
	}
	// The profile's command prefix (a card account wrapper) is dropped: a call
	// needs the Mac's own renewable Claude login.
	flags, _, err := m.resolveProfileLaunchTokens(resolved.profile)
	if err != nil {
		return nil, err
	}
	flags, profileSettings := splitVoiceCallFlags(flags)
	flags = mergeVoiceCallDisallowedTools(flags)
	mcp, err := m.applyPassthroughMCPWithPreparation(ctx, execution, resolved.pt, resolved.agentConfig, resolved.profile, nil)
	if err != nil {
		return nil, err
	}
	cmd := resolved.agent.BuildPassthroughCommand(agents.PassthroughOptions{
		Runtime:       execution.RuntimeName,
		Model:         voiceCallModel(execution, resolved.profile),
		SessionID:     execution.ACPSessionID,
		MCPArgs:       mcp.args,
		CLIFlagTokens: slices.Concat(flags, voiceCallModeArgs(execution), voiceCallEffort, callArgs),
		BaseCommand:   agents.NewCommand(claudePath),
	})
	env, err := m.buildPassthroughEnv(ctx, execution, resolved.rt.RequiredEnv)
	if err != nil {
		return nil, err
	}
	strip := voiceCallStripEnv(resolved.agentConfig, resolved.rt.StripEnv)
	for _, key := range strip {
		delete(env, key)
	}
	return &VoiceCallLaunch{
		ExecutionID:      execution.ID,
		ProcessSessionID: voiceCallProcessSessionPrefix + execution.SessionID,
		ResumeID:         execution.ACPSessionID,
		Argv:             cmd.Args(),
		Env:              env,
		StripEnv:         strip,
		Cwd:              execution.WorkspacePath,
		AutoApprove:      resolved.profile != nil && resolved.profile.AutoApprove,
		ProfileSettings:  profileSettings,
	}, nil
}

// voiceCallBlockedTools open a dialog in the hidden terminal that nobody sees.
var voiceCallBlockedTools = []string{"AskUserQuestion", "ExitPlanMode"}

const disallowedToolsFlag = "--disallowedTools"

// mergeVoiceCallDisallowedTools replaces the profile's --disallowedTools with
// one that also blocks the call's tools. The = form keeps the variadic flag
// from consuming what follows it.
func mergeVoiceCallDisallowedTools(flags []string) []string {
	var rest []string
	tools := append([]string{}, voiceCallBlockedTools...)
	for i := 0; i < len(flags); i++ {
		if value, ok := strings.CutPrefix(flags[i], disallowedToolsFlag+"="); ok {
			tools = append(tools, value)
			continue
		}
		if flags[i] != disallowedToolsFlag {
			rest = append(rest, flags[i])
			continue
		}
		for i+1 < len(flags) && !strings.HasPrefix(flags[i+1], "-") {
			tools = append(tools, flags[i+1])
			i++
		}
	}
	return append(rest, disallowedToolsFlag+"="+strings.Join(tools, ","))
}

// voiceCallStripEnv removes every provider selector and credential Kandev may
// set for Claude, so the call cannot send the Mac's login to a proxy or gateway.
func voiceCallStripEnv(agentConfig agents.Agent, runtimeStrip []string) []string {
	keys := append([]string{}, runtimeStrip...)
	keys = append(keys, remoteauth.ProviderEnvKeys(agentConfig)...)
	return append(keys,
		llmproxy.EnvBaseURL, llmproxy.EnvToken, "KANDEV_LLM_PROXY_NONCE",
		"ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_OAUTH_TOKEN",
		"CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT",
	)
}

// voiceCallModel keeps the model the session runs now; "default" means none.
func voiceCallModel(execution *AgentExecution, profile *AgentProfileInfo) string {
	model := ""
	if state := execution.GetModelState(); state != nil {
		model = state.CurrentModelID
	}
	if model == "" {
		model = effectivePassthroughModel(execution, profile)
	}
	if strings.EqualFold(model, "default") {
		return ""
	}
	return model
}

// voiceCallPermissionModes are the ACP mode ids Claude Code's
// --permission-mode also accepts.
var voiceCallPermissionModes = map[string]bool{
	"default": true, "acceptEdits": true, "plan": true, "bypassPermissions": true, "dontAsk": true, "auto": true,
}

func voiceCallModeArgs(execution *AgentExecution) []string {
	state := execution.GetModeState()
	if state == nil || !voiceCallPermissionModes[state.CurrentModeID] {
		return nil
	}
	return []string{"--permission-mode", state.CurrentModeID}
}

// splitVoiceCallFlags takes --settings out of the profile flags, so the call
// can pass one merged settings file (two --settings flags are not documented
// to merge).
func splitVoiceCallFlags(flags []string) (rest, settings []string) {
	for i := 0; i < len(flags); i++ {
		flag := flags[i]
		switch {
		case flag == "--settings" && i+1 < len(flags):
			settings = append(settings, flags[i+1])
			i++
		case strings.HasPrefix(flag, "--settings="):
			settings = append(settings, strings.TrimPrefix(flag, "--settings="))
		default:
			rest = append(rest, flag)
		}
	}
	return rest, settings
}
