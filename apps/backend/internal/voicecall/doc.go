// Package voicecall runs Claude Code's own `/voice call` on a task's session
// without a visible Claude window. The session's ACP agent is parked, a hidden
// Claude resumes the same conversation on a terminal nobody sees, and the call
// is followed only through the transcript rows and debug-log lines that Claude
// writes. One call runs at a time per backend.
package voicecall
