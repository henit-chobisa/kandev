package voicecall

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// The test binary stands in for Claude Code when fakeEnv is set: it writes the
// transcript and debug-log rows a real call writes, and nothing else.
const (
	fakeEnv      = "VOICECALL_FAKE_CLAUDE"
	fakeAuthEnv  = "VOICECALL_FAKE_AUTH"
	fakeModeEnv  = "VOICECALL_FAKE_MODE"
	fakeResumeID = "resume-1"

	fakeModeSilent = "silent" // never connects
	fakeModeExit   = "exit"   // closes at start
	fakeModeTrust  = "trust"  // asks to trust the folder first

	pasteStart = "\x1b[200~"
	pasteEnd   = "\x1b[201~"

	debugWelcomed = "2026-12-28T10:00:00.000Z [DEBUG] [voice_call] agent-peer: welcomed"
	debugLost     = "2026-12-28T10:00:00.000Z [DEBUG] [voice_call] agent-peer: channel ended kind=error"
	debugLeft     = "2026-12-28T10:00:00.000Z [DEBUG] [voice_call] agent-peer: channel ended kind=closed reason=left"
)

func TestMain(m *testing.M) {
	if os.Getenv(fakeEnv) != "" {
		fakeClaude(os.Args[1:])
		os.Exit(0)
	}
	os.Exit(m.Run())
}

func fakeTranscript(configDir string) string {
	return filepath.Join(configDir, "projects", "p", fakeResumeID+".jsonl")
}

func appendLine(path, line string) {
	file, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return
	}
	defer func() { _ = file.Close() }()
	_, _ = file.WriteString(line + "\n")
}

func systemRow(subtype, content string) string {
	data, _ := json.Marshal(map[string]string{"type": "system", "subtype": subtype, "content": content})
	return string(data)
}

func stdoutRow(text string) string {
	return systemRow("local_command", "<local-command-stdout>"+text+"</local-command-stdout>")
}

type fake struct {
	config string
	debug  string
	muted  bool
}

func fakeClaude(args []string) {
	if len(args) > 0 && args[0] == "auth" {
		fmt.Printf("{\"authMethod\":%q}\n", os.Getenv(fakeAuthEnv))
		return
	}
	f := &fake{config: os.Getenv(configDirEnv)}
	for i, arg := range args {
		if arg == "--debug-file" && i+1 < len(args) {
			f.debug = args[i+1]
		}
	}
	started, _ := json.Marshal(map[string]interface{}{"args": args, "env": os.Environ()})
	_ = os.WriteFile(filepath.Join(f.config, "started.json"), started, 0o600)
	mode := os.Getenv(fakeModeEnv)
	if mode == fakeModeExit {
		return
	}
	raw := exec.Command("stty", "raw", "-echo")
	raw.Stdin = os.Stdin
	_ = raw.Run()
	if mode == fakeModeTrust {
		fmt.Print("Trust this repository?\r\n❯ No, exit\r\n  Yes, I trust this repository\r\nenter to confirm\r\n")
		f.awaitTrust()
	}
	fmt.Print("❯ \r\n")
	f.serve(mode)
}

func (f *fake) awaitTrust() {
	seen := ""
	buffer := make([]byte, 256)
	moved := false
	for !strings.Contains(seen, "\x1b[B\r") {
		n, err := os.Stdin.Read(buffer)
		if err != nil {
			os.Exit(1)
		}
		seen += string(buffer[:n])
		if !moved && strings.Contains(seen, "\x1b[B") {
			moved = true
			fmt.Print("  No, exit\r\n❯ Yes, I trust this repository\r\n")
		}
	}
	appendLine(filepath.Join(f.config, "trusted"), "yes")
}

func (f *fake) serve(mode string) {
	pending := ""
	buffer := make([]byte, 4096)
	for {
		n, err := os.Stdin.Read(buffer)
		if err != nil {
			return
		}
		pending += string(buffer[:n])
		for {
			rest, done := f.consume(pending, mode)
			if done {
				break
			}
			pending = rest
		}
	}
}

// consume handles the first key or submitted message in the input, and reports
// done when more input is needed.
func (f *fake) consume(input, mode string) (string, bool) {
	transcript := fakeTranscript(f.config)
	switch {
	case input == "":
		return input, true
	case strings.HasPrefix(input, "\x18m"):
		f.muted = !f.muted
		text := textUnmuted
		if f.muted {
			text = textMuted
		}
		appendLine(transcript, stdoutRow(text))
		appendLine(filepath.Join(f.config, "keys"), "mute")
		return input[2:], false
	case strings.HasPrefix(input, "\x18h"):
		appendLine(filepath.Join(f.config, "keys"), "hangup")
		return input[2:], false
	case input == keyInterrupt:
		appendLine(filepath.Join(f.config, "keys"), "interrupt")
		appendLine(transcript, `{"type":"user","message":{"content":"[Request interrupted by user]"}}`)
		return "", false
	}
	end := strings.IndexByte(input, '\r')
	if start := strings.Index(input, pasteStart); start >= 0 {
		closed := strings.Index(input, pasteEnd)
		if closed < 0 {
			return input, true
		}
		end = strings.IndexByte(input[closed:], '\r')
		if end >= 0 {
			end += closed
		}
	}
	if end < 0 {
		return input, true
	}
	f.submit(strings.NewReplacer(pasteStart, "", pasteEnd, "", "\r", "\n").Replace(input[:end]), mode)
	return input[end+1:], false
}

func (f *fake) submit(text, mode string) {
	transcript := fakeTranscript(f.config)
	switch text {
	case "/voice call":
		if mode == fakeModeSilent {
			return
		}
		appendLine(transcript, stdoutRow("Started a call with Claude."))
		appendLine(f.debug, debugWelcomed)
	case "/exit":
		os.Exit(0)
	default:
		data, _ := json.Marshal(text)
		appendLine(filepath.Join(f.config, "typed"), string(data))
		appendLine(transcript, `{"type":"user","message":{"content":`+string(data)+`}}`)
	}
}
