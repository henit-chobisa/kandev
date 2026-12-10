package sleepinhibition

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"runtime"
	"testing"
	"time"

	"go.uber.org/zap"
)

// The lid-awake commands. A plain power assertion does not stop a closed
// MacBook lid from sleeping; `pmset -a disablesleep 1` does, and needs root.
// The argv lists are fixed and run with no shell, so they match the narrow
// sudoers rule the settings page shows (LidSetupCommand there).
var (
	lidDisableSleepArgs = []string{"-n", "/usr/bin/pmset", "-a", "disablesleep", "1"}
	lidEnableSleepArgs  = []string{"-n", "/usr/bin/pmset", "-a", "disablesleep", "0"}
)

const (
	lidSudo           = "/usr/bin/sudo"
	lidCommandTimeout = 10 * time.Second
)

// LidSetup says whether the sudoers rule for the lid-awake commands exists.
type LidSetup string

const (
	LidSetupReady   LidSetup = "ready"
	LidSetupMissing LidSetup = "missing"
)

// CommandRunner runs a program with fixed arguments and no shell. Tests pass
// a fake; the real one runs sudo.
type CommandRunner func(ctx context.Context, name string, args ...string) error

// PlatformLidRunner returns the real command runner on macOS, nil elsewhere.
// Test binaries and e2e mock runs get nil, so no test ever runs real pmset.
func PlatformLidRunner() CommandRunner {
	if runtime.GOOS != "darwin" || testing.Testing() || os.Getenv("KANDEV_E2E_MOCK") == "true" {
		return nil
	}
	return func(ctx context.Context, name string, args ...string) error {
		ctx, cancel := context.WithTimeout(ctx, lidCommandTimeout)
		defer cancel()
		return exec.CommandContext(ctx, name, args...).Run()
	}
}

// WithLidAwake turns on the lid-awake hold: while the service holds the Mac
// awake it disables system sleep, so a closed lid does not sleep it. marker is
// a file written while sleep is disabled; a leftover one at start means the
// last run ended without re-enabling sleep. A nil runner leaves it off.
func WithLidAwake(runner CommandRunner, marker string) Option {
	return func(service *Service) {
		if runner != nil && marker != "" {
			service.lid = &lidAwake{run: runner, marker: marker}
		}
	}
}

type lidState int

const (
	lidUnknown lidState = iota
	lidSleepOn
	lidSleepOff
)

// lidAwake runs the pmset commands only when the wanted state changes. Its
// fields are guarded by the service's reconcileMu.
type lidAwake struct {
	run    CommandRunner
	marker string
	// want is the state last asked for, whether or not the command worked,
	// so a missing sudoers rule does not retry on every tick.
	want   lidState
	warned bool
}

// stopLid gives sleep back on a clean shutdown, unless this run never
// touched it. Callers hold reconcileMu.
func (s *Service) stopLid(ctx context.Context) {
	if s.lid == nil || s.lid.want == lidUnknown {
		return
	}
	s.setLid(ctx, false)
}

// recoverLeftoverLid re-enables sleep when a marker says an earlier run disabled
// it and never re-enabled it (a crash or a kill). Callers hold reconcileMu.
func (s *Service) recoverLeftoverLid(ctx context.Context) {
	if s.lid == nil {
		return
	}
	if _, err := os.Stat(s.lid.marker); err != nil {
		return
	}
	if s.logger != nil {
		s.logger.Warn("Re-enabling system sleep left disabled by an earlier run")
	}
	s.setLid(ctx, false)
}

// setLid asks for system sleep off (keepAwake) or back on, once per change.
// Callers hold reconcileMu.
func (s *Service) setLid(ctx context.Context, keepAwake bool) {
	lid := s.lid
	if lid == nil {
		return
	}
	want := lidSleepOn
	args := lidEnableSleepArgs
	if keepAwake {
		want = lidSleepOff
		args = lidDisableSleepArgs
		// The marker goes first, so a crash right after the command still
		// leaves a trace the next start clears.
		if err := os.WriteFile(lid.marker, []byte("disablesleep 1\n"), 0o600); err != nil {
			s.warn("Unable to write the lid-awake marker", err)
		}
	}
	lid.want = want
	err := lid.run(ctx, lidSudo, args...)
	if err != nil {
		if !lid.warned {
			lid.warned = true
			s.warn("Unable to change system sleep with sudo -n pmset; the lid-awake setup is missing", err)
		}
		if keepAwake {
			// Sleep was never disabled, so nothing is left to clear.
			_ = os.Remove(lid.marker)
		}
		s.setStatus(func(status *Status) {
			status.LidSetup = LidSetupMissing
			status.LidAwake = false
		})
		return
	}
	if !keepAwake {
		if rmErr := os.Remove(lid.marker); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
			s.warn("Unable to remove the lid-awake marker", rmErr)
		}
	}
	lid.warned = false
	s.setStatus(func(status *Status) {
		status.LidSetup = LidSetupReady
		status.LidAwake = keepAwake
	})
	if s.logger != nil {
		s.logger.Info("Changed system sleep for the lid-awake hold", zap.Bool("sleep_disabled", keepAwake))
	}
}

// reconcileLid moves the lid state to match the hold, only on a change. The
// first call after start sends a command, so a start with nothing at work
// clears any state left by a crash. With stay-awake off and no away hold
// (engaged false) it acts only to undo its own disable, so an install that
// never uses stay-awake never runs sudo. Callers hold reconcileMu.
func (s *Service) reconcileLid(ctx context.Context, holding, engaged bool, settings Settings) {
	if s.lid == nil {
		return
	}
	if !engaged && s.lid.want != lidSleepOff {
		return
	}
	keepAwake := holding && settings.LidAwakeEnabled()
	want := lidSleepOn
	if keepAwake {
		want = lidSleepOff
	}
	if s.lid.want == want {
		return
	}
	s.setLid(ctx, keepAwake)
}
