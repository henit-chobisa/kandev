package voicecall

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/kandev/kandev/internal/agent/runtime/lifecycle"
)

const (
	configDirEnv     = "CLAUDE_CONFIG_DIR"
	authStatusWindow = 15 * time.Second
	claudeAIAuth     = "claude.ai"
)

var errNotSignedIn = errors.New("claude is not signed in with a claude.ai account")

// launchEnv is the environment the hidden Claude runs with.
func launchEnv(launch *lifecycle.VoiceCallLaunch) []string {
	var env []string
	for _, pair := range os.Environ() {
		key, _, _ := strings.Cut(pair, "=")
		if !slices.Contains(launch.StripEnv, key) {
			env = append(env, pair)
		}
	}
	for key, value := range launch.Env {
		env = append(env, key+"="+value)
	}
	return env
}

func lookupEnv(env []string, key string) string {
	value := ""
	for _, pair := range env {
		if name, found, _ := strings.Cut(pair, "="); name == key {
			value = found
		}
	}
	return value
}

func claudeConfigDir(launch *lifecycle.VoiceCallLaunch) string {
	env := launchEnv(launch)
	if dir := lookupEnv(env, configDirEnv); dir != "" {
		return dir
	}
	return filepath.Join(lookupEnv(env, "HOME"), ".claude")
}

// checkSignIn verifies that calls can use the Claude sign-in of this Mac. The
// command's output names the account, so it is never logged.
func checkSignIn(ctx context.Context, launch *lifecycle.VoiceCallLaunch) error {
	ctx, cancel := context.WithTimeout(ctx, authStatusWindow)
	defer cancel()
	cmd := exec.CommandContext(ctx, launch.Argv[0], "auth", "status", "--json")
	cmd.Env = launchEnv(launch)
	cmd.Dir = launch.Cwd
	output, runErr := cmd.Output()
	var status struct {
		AuthMethod string `json:"authMethod"`
	}
	if err := json.Unmarshal(output, &status); err != nil {
		return fmt.Errorf("%w: auth status unreadable (%v)", errNotSignedIn, runErr)
	}
	if status.AuthMethod != claudeAIAuth {
		return errNotSignedIn
	}
	return nil
}

// conversationCwd is the folder the conversation last ran in, which is where
// Claude looks for it again.
func conversationCwd(transcriptPath, fallback string) string {
	data, err := os.ReadFile(transcriptPath)
	if err != nil {
		return fallback
	}
	lines := bytes.Split(data, []byte("\n"))
	for i := len(lines) - 1; i >= 0; i-- {
		var row struct {
			Cwd string `json:"cwd"`
		}
		if json.Unmarshal(lines[i], &row) != nil || row.Cwd == "" {
			continue
		}
		if info, err := os.Stat(row.Cwd); err == nil && info.IsDir() {
			return row.Cwd
		}
	}
	return fallback
}

var terminalEscapes = regexp.MustCompile(`\x1b\[[0-9;?<>=]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b.`)

// asksForTrust reports whether the startup screen holds the folder trust prompt.
func asksForTrust(screen string) bool {
	text := terminalEscapes.ReplaceAllString(screen, "")
	text = strings.Join(strings.Fields(text), "")
	return strings.Contains(strings.ToLower(text), "trustthisfolder")
}
