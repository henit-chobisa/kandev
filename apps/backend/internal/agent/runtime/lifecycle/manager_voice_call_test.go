package lifecycle

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	agentctl "github.com/kandev/kandev/internal/agent/runtime/agentctl"
	settingsmodels "github.com/kandev/kandev/internal/agent/settings/models"
	agentruntime "github.com/kandev/kandev/internal/agentruntime"
	v1 "github.com/kandev/kandev/pkg/api/v1"
	"github.com/stretchr/testify/require"
)

const (
	voiceTestSession   = "voice-session"
	voiceTestExecution = "voice-execution"
)

type recordingVoiceGuard struct {
	onCall    bool
	ended     []string
	restored  []bool
	cancelled []string
}

func (g *recordingVoiceGuard) IsOnCall(string) bool { return g.onCall }

func (g *recordingVoiceGuard) EndIfActive(_ context.Context, _, reason string, restoreAgent bool) error {
	g.ended = append(g.ended, reason)
	g.restored = append(g.restored, restoreAgent)
	return nil
}

func (g *recordingVoiceGuard) Cancel(_ context.Context, sessionID string) error {
	g.cancelled = append(g.cancelled, sessionID)
	return nil
}

type claudeProfileResolver struct{ profile AgentProfileInfo }

func (r claudeProfileResolver) ResolveProfile(context.Context, string) (*AgentProfileInfo, error) {
	profile := r.profile
	return &profile, nil
}

func voiceTestManager(t *testing.T, guard VoiceCallGuard) (*Manager, *AgentExecution) {
	t.Helper()
	manager := newTestManager(t)
	manager.SetVoiceCallGuard(guard)
	execution := &AgentExecution{
		ID: voiceTestExecution, SessionID: voiceTestSession, TaskID: "voice-task",
		AgentProfileID: "voice-profile", RuntimeName: agentruntime.RuntimeStandalone,
		ACPSessionID: "native-session", Status: v1.AgentStatusReady, WorkspacePath: t.TempDir(), standalonePort: 41234, agentctl: agentctl.NewClient("127.0.0.1", 1, newTestLogger()),
	}
	require.NoError(t, manager.executionStore.Add(execution))
	return manager, execution
}

func TestEveryDoorThatChangesTheAgentEndsTheCallFirst(t *testing.T) {
	ctx := context.Background()
	for _, row := range []struct {
		name     string
		open     func(*Manager)
		reason   string
		restored bool
	}{
		{"launch", func(m *Manager) {
			_, _ = m.Launch(ctx, &LaunchRequest{SessionID: voiceTestSession})
		}, "the task moved", true},
		{"start the agent", func(m *Manager) { _ = m.StartAgentProcess(ctx, voiceTestExecution) },
			"the agent was started again", false},
		{"stop the agent", func(m *Manager) {
			_ = m.StopAgentWithReason(ctx, voiceTestExecution, "task archived", false)
		}, "the agent was stopped", false},
		{"Kandev quits", func(m *Manager) {
			_ = m.StopAgentWithReason(ctx, voiceTestExecution, StopReasonBackendShutdown, false)
		}, "Kandev closed during the call", true},
		{"restart the agent", func(m *Manager) { _ = m.RestartAgentProcess(ctx, voiceTestExecution) },
			"the agent restarted", false},
		{"reset the conversation", func(m *Manager) { _ = m.ResetAgentContext(ctx, voiceTestExecution) },
			"the conversation was reset", false},
		{"change the workspace", func(m *Manager) {
			_ = m.RebindWorkspaceForSession(ctx, voiceTestSession, t.TempDir())
		}, "the workspace changed", false},
		{"clean up the agent", func(m *Manager) {
			_ = m.CleanupStaleExecutionBySessionID(ctx, voiceTestSession)
		}, "the task moved", false},
		{"suspend an idle agent", func(m *Manager) {
			_ = m.SuspendIdle(ctx, IdleSuspensionIdentity{ExecutionID: voiceTestExecution, SessionID: voiceTestSession})
		}, "the agent was suspended", false},
	} {
		t.Run(row.name, func(t *testing.T) {
			guard := &recordingVoiceGuard{}
			manager, _ := voiceTestManager(t, guard)

			row.open(manager)

			require.NotEmpty(t, guard.ended)
			require.Equal(t, row.reason, guard.ended[0])
			require.Equal(t, row.restored, guard.restored[0])
		})
	}
}

func TestASessionOnACallDoesNotProbeAsStale(t *testing.T) {
	for name, onCall := range map[string]bool{"on a call": true, "no call": false} {
		t.Run(name, func(t *testing.T) {
			manager, execution := voiceTestManager(t, &recordingVoiceGuard{onCall: onCall})

			running, _ := manager.ProbeAgentRunningForSession(context.Background(), execution.SessionID)

			require.Equal(t, onCall, running)
		})
	}
}

// The first start's delivery attempt stays stored; tagging the stream opened
// after a call with it dropped every event, so the next prompt never completed.
func TestTheStreamAfterACallBelongsToTheRestartedAgent(t *testing.T) {
	manager, execution := voiceTestManager(t, &recordingVoiceGuard{})
	execution.beginStartupAttempt()
	execution.beginDeliveryStartupAttempt(context.Background())

	_ = manager.restartParkedAgent(context.Background(), execution)

	generation, _ := execution.deliveryStreamStartupSnapshot()
	require.Equal(t, execution.startupAttemptSnapshot(), generation)
}

func TestStopWhileOnACallGoesToTheCall(t *testing.T) {
	guard := &recordingVoiceGuard{onCall: true}
	manager, _ := voiceTestManager(t, guard)

	require.NoError(t, manager.CancelAgentBySessionID(context.Background(), voiceTestSession))

	require.Equal(t, []string{voiceTestSession}, guard.cancelled)
}

// fakeClaudeOnPath puts an executable named claude first on PATH.
func fakeClaudeOnPath(t *testing.T) string {
	t.Helper()
	directory := t.TempDir()
	path := filepath.Join(directory, "claude")
	require.NoError(t, os.WriteFile(path, []byte("#!/bin/sh\n"), 0o700))
	t.Setenv("PATH", directory+string(os.PathListSeparator)+os.Getenv("PATH"))
	return path
}

func claudeProfile(flags ...string) claudeProfileResolver {
	profile := AgentProfileInfo{ProfileID: "voice-profile", AgentName: "claude-acp", Model: "default"}
	for _, flag := range flags {
		profile.CLIFlags = append(profile.CLIFlags, settingsmodels.CLIFlag{Flag: flag, Enabled: true})
	}
	return claudeProfileResolver{profile: profile}
}

func TestTheHiddenClaudeResumesTheSameSessionWithTheMacsOwnLogin(t *testing.T) {
	claudePath := fakeClaudeOnPath(t)
	manager, execution := voiceTestManager(t, &recordingVoiceGuard{})
	resolver := claudeProfile("--disallowedTools WebSearch", "--effort high", `--settings '{"theme":"dark"}'`)
	resolver.profile.AutoApprove = true
	manager.profileResolver = resolver
	execution.setRuntimeEnvironment(map[string]string{
		"ANTHROPIC_API_KEY": "key", "ANTHROPIC_BASE_URL": "http://proxy", "CLAUDE_CODE_USE_BEDROCK": "1",
		"CLAUDE_CONFIG_DIR": "/somewhere/claude",
	})

	launch, err := manager.PrepareVoiceCall(context.Background(), voiceTestSession, []string{"--debug-file", "/tmp/log"})

	require.NoError(t, err)
	argv := strings.Join(launch.Argv, " ")
	require.Equal(t, claudePath, launch.Argv[0])
	require.Contains(t, argv, "native-session")
	require.Contains(t, argv, "--disallowedTools=AskUserQuestion,ExitPlanMode,WebSearch")
	require.Contains(t, argv, "--debug-file /tmp/log")
	require.Greater(t, strings.Index(argv, "--effort low"), strings.Index(argv, "--effort high"), "the last one counts")
	require.NotContains(t, argv, "--settings")
	require.NotContains(t, argv, "--model")
	require.Equal(t, []string{`{"theme":"dark"}`}, launch.ProfileSettings)
	require.True(t, launch.AutoApprove)
	require.Equal(t, "voicecall:"+voiceTestSession, launch.ProcessSessionID)
	require.Equal(t, "/somewhere/claude", launch.Env["CLAUDE_CONFIG_DIR"])
	for _, key := range []string{"ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_USE_BEDROCK"} {
		require.NotContains(t, launch.Env, key)
		require.True(t, slices.Contains(launch.StripEnv, key), key)
	}
}

func TestSessionsThatCannotTakeACall(t *testing.T) {
	fakeClaudeOnPath(t)
	for _, row := range []struct {
		name    string
		session string
		change  func(*Manager, *AgentExecution)
		want    error
	}{
		{"never started", "another-session", func(*Manager, *AgentExecution) {}, ErrVoiceCallNotStarted},
		{"running on another computer", voiceTestSession, func(_ *Manager, e *AgentExecution) {
			e.RuntimeName = agentruntime.RuntimeDocker
		}, ErrVoiceCallRemote},
		{"a terminal session", voiceTestSession, func(_ *Manager, e *AgentExecution) {
			e.IsPassthrough = true
		}, ErrVoiceCallUnavailable},
		{"no Claude conversation yet", voiceTestSession, func(_ *Manager, e *AgentExecution) {
			e.ACPSessionID = ""
		}, ErrVoiceCallUnavailable},
		{"another agent", voiceTestSession, func(m *Manager, _ *AgentExecution) {
			m.profileResolver = &MockProfileResolver{}
		}, ErrVoiceCallUnavailable},
	} {
		t.Run(row.name, func(t *testing.T) {
			manager, execution := voiceTestManager(t, &recordingVoiceGuard{})
			manager.profileResolver = claudeProfile()
			row.change(manager, execution)

			_, err := manager.PrepareVoiceCall(context.Background(), row.session, nil)

			require.ErrorIs(t, err, row.want)
		})
	}
}
