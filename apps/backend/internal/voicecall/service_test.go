package voicecall

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/kandev/kandev/internal/agent/runtime/lifecycle"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func talkRow(text string) string { return systemRow("voice_call_talk", text) }

const (
	turnDone   = `{"type":"system","subtype":"turn_duration"}`
	typedRow   = `{"type":"user","message":{"content":"do it"}}`
	agentReply = `{"type":"assistant","message":{"content":[{"type":"text","text":"On it."},{"type":"tool_use","name":"Read","input":{"file_path":"a.go"}}]}}`
)

func lines(r record) []string {
	var all []string
	for _, e := range r.Entries {
		all = append(all, e.Who+": "+e.Text)
	}
	return all
}

func (h *harness) running() bool { return h.runner.IsProcessRunning("voicecall:" + testSession) }

// gone checks what must hold after any end.
func (h *harness) gone(t *testing.T) {
	t.Helper()
	assert.Eventually(t, func() bool { return !h.running() && len(h.callDirs()) == 0 && !h.service.IsOnCall(testSession) },
		10*time.Second, 20*time.Millisecond, "the call left its Claude or folder behind")
}

// T1.1-T1.5: a call from start to end.
func TestCallShowsWhatIsSaidAndDoneThenReturnsTheSession(t *testing.T) {
	t.Setenv("ANTHROPIC_API_KEY", "not-for-the-call")
	h := newHarness(t, nil)
	h.startLive()
	require.Equal(t, 1, h.agent.count("park"))
	require.Eventually(t, func() bool { return h.agent.count("idle") == 1 }, 5*time.Second, 10*time.Millisecond)

	h.row(talkRow("[TALK FROM A VOICE CALL - NOT USER INPUT]\nUser (voice): fix the test\nClaude (voice): Looking now."))
	h.row(agentReply)
	h.row(turnDone)
	rec := h.eventually("four lines", func(r record) bool { return len(r.Entries) == 4 && !r.TurnRunning })
	assert.Equal(t, []string{"you: fix the test", "claude: Looking now.", "agent: On it.", "tool: a.go"}, lines(rec))

	require.NoError(t, h.service.Mute(context.Background(), testSession, true))
	h.waitFile("keys", "mute")
	assert.True(t, h.eventually("muted", func(r record) bool { return r.Muted }).Muted)
	require.NoError(t, h.service.Mute(context.Background(), testSession, false))
	h.eventually("unmuted", func(r record) bool { return !r.Muted })

	var started struct {
		Args []string `json:"args"`
		Env  []string `json:"env"`
	}
	require.NoError(t, json.Unmarshal([]byte(h.read("started.json")), &started))
	assert.NotContains(t, started.Env, "ANTHROPIC_API_KEY=not-for-the-call")
	assert.Contains(t, started.Args, "--settings")

	require.NoError(t, h.service.End(context.Background(), testSession))
	rec = h.waitState(stateEnded)
	assert.Empty(t, rec.Problem)
	assert.NotNil(t, rec.EndedAt)
	assert.Len(t, rec.Entries, 4, "each line appears once")
	assert.Contains(t, h.read("keys"), "hangup")
	assert.Equal(t, 1, h.agent.count("unpark"))
	h.gone(t)
}

// T1.6, T1.7, T1.8 and the Stop button.
func TestHowACallEnds(t *testing.T) {
	rows := []struct {
		name string
		mode string
		act  func(t *testing.T, h *harness)
		want func(t *testing.T, h *harness, r record)
	}{
		{name: "hang up mid-step lets the step finish", act: func(t *testing.T, h *harness) {
			h.row(typedRow)
			h.eventually("a running turn", func(r record) bool { return r.TurnRunning })
			require.NoError(t, h.service.End(context.Background(), testSession))
			h.waitState(stateFinishing)
			time.Sleep(200 * time.Millisecond)
			assert.True(t, h.running(), "Claude was stopped mid-step")
			h.row(agentReply)
			h.row(turnDone)
		}, want: func(t *testing.T, h *harness, r record) {
			assert.Equal(t, []string{"agent: On it.", "tool: a.go"}, lines(r))
		}},
		{name: "stop while finishing interrupts and ends", act: func(t *testing.T, h *harness) {
			h.row(typedRow)
			h.eventually("a running turn", func(r record) bool { return r.TurnRunning })
			require.NoError(t, h.service.End(context.Background(), testSession))
			h.waitState(stateFinishing)
			require.NoError(t, h.service.Cancel(context.Background(), testSession))
		}, want: func(t *testing.T, h *harness, _ record) {
			assert.Contains(t, h.read("keys"), "interrupt")
		}},
		{name: "saying goodbye ends the call", act: func(t *testing.T, h *harness) {
			h.debugLog(debugLeft)
		}, want: func(t *testing.T, h *harness, r record) {
			assert.Empty(t, r.Problem)
		}},
		{name: "the folder is trusted on the way in", mode: fakeModeTrust, act: func(t *testing.T, h *harness) {
			require.NoError(t, h.service.End(context.Background(), testSession))
		}, want: func(t *testing.T, h *harness, _ record) {
			assert.Contains(t, h.read("trusted"), "yes")
		}},
	}
	for _, row := range rows {
		t.Run(row.name, func(t *testing.T) {
			h := newHarness(t, map[string]string{fakeModeEnv: row.mode})
			h.startLive()
			row.act(t, h)
			rec := h.waitState(stateEnded)
			row.want(t, h, rec)
			assert.Equal(t, 1, h.agent.count("unpark"))
			h.gone(t)
		})
	}
}

// T1.9, T1.10, T3.5-T3.10 and the Unpark failure.
func TestCallProblems(t *testing.T) {
	stderr := func(text string) string { return systemRow("informational", text) }
	rows := []struct {
		name    string
		mode    string
		live    func(h *harness)
		setup   func(h *harness)
		problem string
		text    string
		endText string
	}{
		{name: "Claude closes at start", mode: fakeModeExit, problem: problemFailed, text: endTextClaudeClosed},
		{name: "never connects", mode: fakeModeSilent, setup: func(h *harness) { h.service.timings.connect = time.Second },
			problem: problemFailed, text: endTextNoConnect},
		{name: "parking fails", setup: func(h *harness) { h.agent.parkErr = errors.New("busy") },
			problem: problemFailed, text: endTextNoConnect},
		{name: "login expired", live: func(h *harness) { h.row(stderr("Call ended. Your login has expired.")) },
			problem: problemSignIn, text: "Your login has expired."},
		{name: "microphone refused", live: func(h *harness) { h.row(stderr("Microphone access is denied.")) },
			problem: problemMic, text: "Microphone access is denied."},
		{name: "no microphone", live: func(h *harness) { h.row(stderr("No microphone found.")) },
			problem: problemMic, text: "No microphone found."},
		{name: "connection lost", live: func(h *harness) { h.debugLog(debugLost) }, problem: problemDropped},
		{name: "another reason", live: func(h *harness) { h.row(stderr("Call ended. Something new.")) },
			problem: problemFailed, text: "Something new."},
		{name: "the session cannot be reopened", setup: func(h *harness) { h.agent.unparkErr = errors.New("gone") },
			live: func(h *harness) { h.debugLog(debugLeft) }, endText: endTextNoReopen},
	}
	for _, row := range rows {
		t.Run(row.name, func(t *testing.T) {
			h := newHarness(t, map[string]string{fakeModeEnv: row.mode})
			if row.setup != nil {
				row.setup(h)
			}
			h.start()
			if row.live != nil {
				h.waitState(stateLive)
				row.live(h)
			}
			rec := h.waitState(stateEnded)
			assert.Equal(t, row.problem, rec.Problem)
			assert.Equal(t, row.text, rec.ProblemText)
			assert.Equal(t, row.endText, rec.EndText)
			h.gone(t)
			kept, err := filepath.Glob(filepath.Join(h.dataDir, "voice-call-logs", "*.log"))
			require.NoError(t, err)
			switch row.problem {
			case problemDropped:
				require.Len(t, kept, 1)
				why, err := os.ReadFile(kept[0])
				require.NoError(t, err)
				assert.Contains(t, string(why), debugLost)
			case "":
				assert.Empty(t, kept)
			}
		})
	}
}

// T3.3, T3.4, T3.11, T3.13, T3.15.
func TestCallsThatAreRefused(t *testing.T) {
	rows := []struct {
		name   string
		remote bool
		env    map[string]string
		setup  func(h *harness)
		code   string
		text   string
	}{
		{name: "another device", remote: true, code: CodeNotHere, text: textOnlyThisMac},
		{name: "remote task", setup: func(h *harness) { h.agent.prepareErr = lifecycle.ErrVoiceCallRemote }, code: CodeNotHere, text: textLocalTask},
		{name: "not Claude", setup: func(h *harness) { h.sessions.set(func(f *Facts) { f.Supported = false }) }, code: CodeUnsupported, text: textUnsupported},
		{name: "never started", setup: func(h *harness) { h.sessions.set(func(f *Facts) { f.Started = false }) }, code: CodeNotIdle, text: textStartFirst},
		{name: "a question is open", setup: func(h *harness) { h.sessions.set(func(f *Facts) { f.HasOpenAsk = true }) }, code: CodeNotIdle, text: textAnswerFirst},
		{name: "not signed in", env: map[string]string{fakeAuthEnv: "none"}, code: CodeSignIn, text: textSignIn},
		{name: "no conversation yet", setup: func(h *harness) { h.agent.launch.ResumeID = "missing" }, code: CodeNotIdle, text: textStartFirst},
	}
	for _, row := range rows {
		t.Run(row.name, func(t *testing.T) {
			h := newHarness(t, row.env)
			if row.setup != nil {
				row.setup(h)
			}
			_, err := h.service.Start(context.Background(), testSession, !row.remote)
			var refusal *StartError
			require.ErrorAs(t, err, &refusal)
			assert.Equal(t, row.code, refusal.Code)
			assert.Equal(t, row.text, refusal.Text)
			assert.Zero(t, h.agent.count("park"), "the agent was touched")
			assert.Empty(t, h.messages.byID)
		})
	}
}

func TestOneCallAtATime(t *testing.T) {
	h := newHarness(t, nil)
	h.startLive()
	again, err := h.service.Start(context.Background(), testSession, true)
	require.NoError(t, err)
	assert.Equal(t, h.callID, again, "a double click starts one call")
	assert.Len(t, h.messages.byID, 1)

	_, err = h.service.Start(context.Background(), "session-2", true)
	var refusal *StartError
	require.ErrorAs(t, err, &refusal)
	assert.Equal(t, CodeBusy, refusal.Code)
	assert.Equal(t, testTask, refusal.OtherTaskID)
	assert.Equal(t, "You're on a call in Fix login", refusal.Text)
}

// T3.1, T3.2.
func TestCallWaitsForTheStepToFinish(t *testing.T) {
	rows := []struct {
		name string
		act  func(t *testing.T, h *harness)
		want string
		park int
	}{
		{name: "connects when the step ends", act: func(t *testing.T, h *harness) {
			h.service.StartWaitingCall(testSession)
			h.waitState(stateLive)
			require.NoError(t, h.service.End(context.Background(), testSession))
		}, park: 1},
		{name: "cancelled", act: func(t *testing.T, h *harness) {
			require.NoError(t, h.service.CancelWait(context.Background(), testSession))
		}, want: endTextCancelled},
		{name: "dropped because a question opened", act: func(t *testing.T, h *harness) {
			h.service.CancelWaitingCall(context.Background(), testSession, "Claude asked a question")
		}, want: "Call cancelled: Claude asked a question"},
		{name: "the agent changes", act: func(t *testing.T, h *harness) {
			require.NoError(t, h.service.EndIfActive(context.Background(), testSession, "the task moved", false))
		}, want: "Call cancelled: the task moved"},
	}
	for _, row := range rows {
		t.Run(row.name, func(t *testing.T) {
			h := newHarness(t, nil)
			h.sessions.set(func(f *Facts) { f.Idle, f.Working = false, true })
			h.start()
			assert.Equal(t, stateWaiting, h.record().State)
			assert.False(t, h.service.IsOnCall(testSession), "a waiting call leaves the agent alone")
			row.act(t, h)
			assert.Equal(t, row.want, h.waitState(stateEnded).EndText)
			assert.Equal(t, row.park, h.agent.count("park"))
			h.gone(t)
		})
	}
}

// T2.10, T1 doors.
func TestCallEndsWhenTheAgentChanges(t *testing.T) {
	for name, restore := range map[string]bool{"the agent is replaced": false, "the agent is restored first": true} {
		t.Run(name, func(t *testing.T) {
			h := newHarness(t, nil)
			h.startLive()
			h.row(typedRow)
			h.eventually("a running turn", func(r record) bool { return r.TurnRunning })
			asked := h.hook(h.secret(), "Bash", "make build")
			h.waitApprovals(1)

			require.NoError(t, h.service.EndIfActive(context.Background(), testSession, "the task moved", restore))

			rec := h.record()
			assert.Equal(t, stateEnded, rec.State)
			assert.Equal(t, "Call ended: the task moved", rec.EndText)
			assert.Equal(t, denyCallEnded, approvals(rec)[0].Note)
			assert.False(t, await(t, asked).allowed)
			assert.Equal(t, map[bool]int{false: 0, true: 1}[restore], h.agent.count("unpark"))
			assert.Equal(t, restore, h.service.TakeSettleOnly(testSession), "a cut turn completes no workflow step")
			h.gone(t)
		})
	}
}

// T2.5-T2.8, T2.12-T2.16.
func TestPermissionRequests(t *testing.T) {
	h := newHarness(t, nil)
	h.startLive()
	secret := h.secret()

	assert.Equal(t, http.StatusForbidden, await(t, h.hook("wrong", "Bash", "rm -rf x")).status)
	assert.Equal(t, http.StatusForbidden, await(t, h.hook("", "Bash", "rm -rf x")).status)
	for _, own := range []string{"mcp__kandev__move_task_kandev", "mcp__kandev-walkthroughs__draw_board_kandev"} {
		assert.True(t, await(t, h.hook(secret, own, "")).allowed, own)
	}
	assert.Empty(t, approvals(h.record()), "Kandev's own tools ask nothing")

	first := h.hook(secret, "Bash", "make build")
	second := h.hook(secret, "Bash", "make deploy")
	asked := h.waitApprovals(2)
	byText := func(text string) string {
		return asked[slices.IndexFunc(asked, func(e entry) bool { return e.Text == text })].RequestID
	}
	answer := func(command, behavior string) {
		require.NoError(t, h.service.Answer(context.Background(), testSession, byText(command), behavior))
	}
	h.row(talkRow("User (voice): yes go ahead"))
	answer("make deploy", behaviorDeny)
	assert.False(t, await(t, second).allowed)
	assert.Empty(t, first, "a spoken yes or the other answer resolved it")
	answer("make build", behaviorAllow)
	assert.True(t, await(t, first).allowed)
	answer("make build", behaviorDeny)

	decisions := map[string]string{}
	for _, e := range approvals(h.record()) {
		decisions[e.Text] = e.Decision + e.Note
	}
	assert.Equal(t, map[string]string{"make build": behaviorAllow, "make deploy": behaviorDeny}, decisions)

	h.service.timings.approval = 200 * time.Millisecond
	late := await(t, h.hook(secret, "Bash", "make slow"))
	assert.False(t, late.allowed)
	assert.Contains(t, late.body, denyNoAnswer)
	assert.Equal(t, denyNoAnswer, approvals(h.record())[2].Note)

	h.service.timings.approval = 20 * time.Second
	open := h.hook(secret, "Bash", "make last")
	h.waitApprovals(4)
	require.NoError(t, h.service.End(context.Background(), testSession))
	assert.Contains(t, await(t, open).body, denyCallEnded)
	h.waitState(stateEnded)
	assert.Equal(t, http.StatusForbidden, await(t, h.hook(secret, "Bash", "ls")).status, "the secret ends with the call")
}

func TestOnlyKandevsOwnServersSkipTheQuestion(t *testing.T) {
	for tool, own := range map[string]bool{
		"mcp__kandev__move_task_kandev":               true,
		"mcp__kandev-walkthroughs__draw_board_kandev": true,
		"mcp__kandev-lookalike__draw_board_kandev":    false,
		"mcp__github__create_issue":                   false,
		"Bash":                                        false,
	} {
		assert.Equal(t, own, isKandevTool(tool), tool)
	}
}

func TestAutoApproveProfileAsksNothing(t *testing.T) {
	h := newHarness(t, nil)
	h.agent.launch.AutoApprove = true
	h.startLive()
	assert.True(t, await(t, h.hook(h.secret(), "Bash", "make build")).allowed)
	assert.Empty(t, approvals(h.record()))
}

// T2.1, T2.2, T2.4, T2.17, T2.18.
func TestTypingIntoACall(t *testing.T) {
	rows := []struct{ name, typed, received string }{
		{name: "plain", typed: "run the tests", received: "run the tests\n"},
		{name: "several lines stay one message", typed: "one\r\ntwo", received: "one\ntwo\n"},
		{name: "a slash command is plain text", typed: "/clear", received: " /clear\n"},
		{name: "a shell line is plain text", typed: "!rm -rf x", received: " !rm -rf x\n"},
		{name: "keys cannot be pressed", typed: "a\x1b\x18hb", received: "ahb\n"},
	}
	h := newHarness(t, nil)
	h.startLive()
	for i, row := range rows {
		require.NoError(t, h.service.TypeIntoCall(context.Background(), testSession, row.typed), row.name)
		var got []string
		require.Eventually(t, func() bool {
			got = nil
			for _, line := range splitLines(h.read("typed")) {
				var text string
				require.NoError(t, json.Unmarshal([]byte(line), &text))
				got = append(got, text+"\n")
			}
			return len(got) == i+1
		}, 10*time.Second, 20*time.Millisecond, row.name)
		assert.Equal(t, row.received, got[i], row.name)

		assert.ErrorIs(t, h.service.TypeIntoCall(context.Background(), testSession, "again"), errNotLive, "a turn is running")
		// The stored record lags behind the call, so wait for this turn in it.
		h.eventually("a running turn", func(r record) bool { return r.TurnRunning })
		h.row(turnDone)
		h.eventually("an idle call", func(r record) bool { return !r.TurnRunning })
	}
	assert.NotContains(t, h.read("keys"), "hangup")
	assert.ErrorIs(t, h.service.TypeIntoCall(context.Background(), testSession, "\x1b"), errEmpty)

	require.NoError(t, h.service.TypeIntoCall(context.Background(), testSession, "long job"))
	h.eventually("a running turn", func(r record) bool { return r.TurnRunning })
	require.NoError(t, h.service.Cancel(context.Background(), testSession))
	h.waitFile("keys", "interrupt")
	rec := h.eventually("an idle call", func(r record) bool { return !r.TurnRunning })
	assert.Equal(t, stateLive, rec.State, "Stop keeps the call")
}

func TestClaudeHearsOfTheBoard(t *testing.T) {
	h := newHarness(t, nil)
	h.startLive()
	require.NoError(t, h.service.TypeIntoCall(context.Background(), testSession, "long job"))
	h.waitFile("typed", "long job")
	require.NoError(t, h.service.Tell(context.Background(), testTask, testSession, "I opened it"))
	require.NoError(t, h.service.Tell(context.Background(), "another-task", testSession, "not this one"))
	time.Sleep(5 * h.service.timings.tick)
	assert.NotContains(t, h.read("typed"), "I opened it", "a turn is running")
	h.row(turnDone)
	h.waitFile("typed", "I opened it")
	assert.NotContains(t, h.read("typed"), "not this one")
}

func splitLines(text string) []string {
	var out []string
	for _, line := range strings.Split(text, "\n") {
		if line != "" {
			out = append(out, line)
		}
	}
	return out
}

// T3.12.
func TestRestartClosesCallsLeftOpen(t *testing.T) {
	h := newHarness(t, nil)
	rows := []struct{ before, state, endText string }{
		{before: stateLive, state: stateEnded, endText: endTextRestarted},
		{before: stateWaiting, state: stateEnded, endText: endTextRestarted},
		{before: stateEnded, state: stateEnded},
	}
	for i, row := range rows {
		rec := record{CallID: string(rune('a' + i)), State: row.before, TurnRunning: true}
		rec.add(whoApproval, "make build")
		require.NoError(t, createRecord(context.Background(), h.messages, testTask, testSession, &rec))
	}
	require.NoError(t, os.MkdirAll(h.service.callsDir()+"/call-old", 0o700))

	require.NoError(t, h.service.Reconcile(context.Background()))

	for i, row := range rows {
		message, err := h.messages.GetMessage(context.Background(), recordMessageID(string(rune('a'+i))))
		require.NoError(t, err)
		rec := decodeRecord(t, *message)
		assert.Equal(t, row.state, rec.State, row.before)
		assert.Equal(t, row.endText, rec.EndText, row.before)
		if row.before != stateEnded {
			assert.Equal(t, behaviorDeny, rec.Entries[0].Decision)
		}
	}
	assert.NoDirExists(t, h.service.callsDir())
	assert.False(t, h.service.IsOnCall(testSession))
}

func TestHangingUpDuringTheOpeningStopsClaude(t *testing.T) {
	rows := []struct {
		name  string
		rows  []string
		state string
	}{
		{name: "nobody spoke", state: stateEnded},
		{name: "the person asked for something", rows: []string{talkRow("User (voice): do it")}, state: stateFinishing},
	}
	for _, row := range rows {
		t.Run(row.name, func(t *testing.T) {
			h := newHarness(t, nil)
			h.service.deps.Opening = func(context.Context, string) (string, error) { return "where it stands", nil }
			h.startLive()
			h.eventually("the opening turn", func(r record) bool { return r.TurnRunning })
			for _, line := range row.rows {
				h.row(line)
				h.eventually("the person's line", func(r record) bool { return r.has(whoYou) })
			}
			require.NoError(t, h.service.End(context.Background(), testSession))
			h.waitState(row.state)
			assert.Equal(t, row.state == stateFinishing, h.running())
			if row.state == stateFinishing {
				h.row(turnDone)
				h.waitState(stateEnded)
			}
			assert.Equal(t, 1, h.agent.count("unpark"))
		})
	}
}

func TestClaudeOpensTheCallBriefed(t *testing.T) {
	h := newHarness(t, nil)
	h.service.deps.Opening = func(_ context.Context, taskID string) (string, error) { return "where " + taskID + " stands", nil }
	h.startLive()
	h.waitFile("typed", "where "+testTask+" stands")
	h.eventually("the opening turn", func(r record) bool { return r.TurnRunning })
	h.row(turnDone)
	h.eventually("an idle call", func(r record) bool { return !r.TurnRunning })
	assert.True(t, h.service.TakeSettleOnly(testSession), "the opening moves no workflow step")

	require.NoError(t, h.service.TypeIntoCall(context.Background(), testSession, "a real question"))
	h.eventually("a running turn", func(r record) bool { return r.TurnRunning })
	h.row(turnDone)
	h.eventually("an idle call", func(r record) bool { return !r.TurnRunning })
	assert.False(t, h.service.TakeSettleOnly(testSession), "a real turn does")
}
