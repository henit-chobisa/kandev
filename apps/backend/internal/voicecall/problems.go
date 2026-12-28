package voicecall

import "strings"

// trimCallEnded drops the lead-in the call strip already says.
func trimCallEnded(text string) string {
	return strings.TrimSpace(strings.TrimPrefix(text, textCallEnded))
}

// The problems the call strip offers a way out of.
const (
	problemSignIn  = "signin"
	problemMic     = "mic"
	problemDropped = "dropped"
	problemFailed  = "failed"
)

// claudeProblems maps Claude Code's call messages to a problem. The first match
// wins.
var claudeProblems = []struct{ needle, problem string }{
	{"login has expired", problemSignIn},
	{"with your login", problemSignIn},
	{"Voice calls need", problemSignIn},
	{"couldn't be verified", problemSignIn},
	{"add voice calls to your login", problemSignIn},
	{"renew your login", problemSignIn},
	{"Microphone access is denied", problemMic},
	{"No microphone found", problemMic},
	{"microphone or speaker", problemMic},
	{"ask for the microphone", problemMic},
	{"audio connection was lost", problemDropped},
	{"call was lost", problemDropped},
	{"reach the voice service", problemDropped},
	{"blocks the call's audio", problemDropped},
	{"went to sleep", problemDropped},
	{"ended unexpectedly", problemDropped},
	{"Usage limit reached", problemFailed},
	{"conversation got too l", problemFailed},
	{"safeguards ended the call", problemFailed},
	{"Update Claude Code", problemFailed},
	{"start the call", problemFailed},
	{"Voice calls aren't available", problemFailed},
	{"disabled by your organization", problemFailed},
	{"Already on a call", problemFailed},
	{"call is already starting", problemFailed},
}

const (
	textStarted     = "Started a call"
	textMuted       = "Muted the microphone"
	textUnmuted     = "Unmuted the microphone"
	textEndedByUser = "Ended the call"
	textCallEnded   = "Call ended."
)

// classifyProblem returns the problem a Claude message reports, or "".
func classifyProblem(text string) string {
	for _, known := range claudeProblems {
		if strings.Contains(text, known.needle) {
			return known.problem
		}
	}
	return ""
}
