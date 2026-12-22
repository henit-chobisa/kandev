package sleepinhibition

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/kandev/kandev/internal/task/models"
)

const SettingsKey = "task_sleep_inhibition"

type IssueCode string

const (
	IssueUnsupportedPlatform      IssueCode = "unsupported_platform"
	IssueSystemServiceUnavailable IssueCode = "system_service_unavailable"
	IssueRequestFailed            IssueCode = "request_failed"
)

type Platform string

const (
	PlatformDarwin  Platform = "darwin"
	PlatformWindows Platform = "windows"
	PlatformLinux   Platform = "linux"
	PlatformOther   Platform = "other"
)

var (
	ErrInvalidPersisted = errors.New("invalid persisted task sleep inhibition settings")
	ErrUnsupported      = errors.New("sleep inhibition is unsupported on this platform")
)

type IssueError struct {
	Code IssueCode
	Err  error
}

func (e *IssueError) Error() string {
	if e == nil || e.Err == nil {
		return string(e.Code)
	}
	return fmt.Sprintf("%s: %v", e.Code, e.Err)
}

func (e *IssueError) Unwrap() error { return e.Err }

func NewIssueError(code IssueCode, err error) error {
	return &IssueError{Code: code, Err: err}
}

func IsInvalidPersisted(err error) bool { return errors.Is(err, ErrInvalidPersisted) }

func IssueFromError(err error) IssueCode {
	if err == nil {
		return ""
	}
	var issue *IssueError
	if errors.As(err, &issue) && issue != nil {
		return issue.Code
	}
	if errors.Is(err, ErrUnsupported) {
		return IssueUnsupportedPlatform
	}
	return IssueRequestFailed
}

// DefaultGraceMinutes is how long the Mac stays awake after the last work
// ends, so a stalled or done notification still goes out.
const DefaultGraceMinutes = 15

// MaxGraceMinutes and MaxAwayMinutes bound what a client may ask for.
const (
	MaxGraceMinutes = 240
	MaxAwayMinutes  = 24 * 60
)

type Settings struct {
	Enabled bool `json:"enabled"`
	// GraceMinutes keeps the Mac awake this long after the last work ends.
	// Zero means DefaultGraceMinutes.
	GraceMinutes int `json:"grace_minutes,omitempty"`
	// AwayUntil keeps the Mac awake until this time even with no work, so
	// work can be started from a phone later. Nil when no away hold is set.
	AwayUntil *time.Time `json:"away_until,omitempty"`
	// LidAwake disables system sleep while holding, so a closed MacBook lid
	// does not sleep it. Nil means on; it needs a one-time sudoers rule.
	LidAwake *bool `json:"lid_awake,omitempty"`
}

// LidAwakeEnabled is the effective lid-awake choice: on unless turned off.
func (s Settings) LidAwakeEnabled() bool {
	return s.LidAwake == nil || *s.LidAwake
}

// Grace is the effective grace period.
func (s Settings) Grace() time.Duration {
	minutes := s.GraceMinutes
	if minutes <= 0 {
		minutes = DefaultGraceMinutes
	}
	return time.Duration(minutes) * time.Minute
}

// HoldReason says why the Mac is held awake.
type HoldReason string

const (
	HoldWork  HoldReason = "work"
	HoldGrace HoldReason = "grace"
	HoldAway  HoldReason = "away"
)

type Status struct {
	Platform  Platform  `json:"platform"`
	Supported bool      `json:"supported"`
	Active    bool      `json:"active"`
	Issue     IssueCode `json:"issue,omitempty"`
	// Reason and HoldUntil describe the current hold: work (until it ends),
	// grace or away (until HoldUntil). Empty when nothing is held.
	Reason    HoldReason `json:"reason,omitempty"`
	HoldUntil *time.Time `json:"hold_until,omitempty"`
	// LidSetup says whether the lid-awake sudoers rule works (ready) or is
	// missing; empty before the first try and off macOS. LidAwake is true
	// while system sleep is disabled.
	LidSetup LidSetup `json:"lid_setup,omitempty"`
	LidAwake bool     `json:"lid_awake"`
}

// Update is a partial change to Settings. AwayMinutes starts an away hold of
// that many minutes from now; zero cancels it.
type Update struct {
	Enabled      *bool
	GraceMinutes *int
	AwayMinutes  *int
	LidAwake     *bool
}

type Response struct {
	Settings Settings `json:"settings"`
	Status   Status   `json:"status"`
}

type SessionReader interface {
	ListActiveTaskSessions(ctx context.Context) ([]*models.TaskSession, error)
}

type Lease interface {
	Release() error
	Done() <-chan error
}

type Inhibitor interface {
	Platform() Platform
	Supported() bool
	Acquire(ctx context.Context) (Lease, error)
}
