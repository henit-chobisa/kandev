package sleepinhibition

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/kandev/kandev/internal/task/models"
)

// fakeRunner records each command instead of running it; no test runs pmset.
type fakeRunner struct {
	mu    sync.Mutex
	calls []string
	err   error
}

func (r *fakeRunner) run(_ context.Context, name string, args ...string) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.calls = append(r.calls, name+" "+strings.Join(args, " "))
	return r.err
}

func (r *fakeRunner) count(arg string) int {
	r.mu.Lock()
	defer r.mu.Unlock()
	want := "/usr/bin/sudo -n /usr/bin/pmset -a disablesleep " + arg
	n := 0
	for _, call := range r.calls {
		if call == want {
			n++
		}
	}
	return n
}

func TestLidAwake(t *testing.T) {
	ctx := context.Background()
	enabled := true
	cases := []struct {
		name        string
		leftover    bool
		sudoErr     error
		steps       func(reader *fakeSessionReader, clock *fakeClock, service *Service)
		wantDisable int
		wantEnable  int
		wantSetup   LidSetup
		wantMarker  bool
	}{
		{
			name: "hold disables sleep once",
			steps: func(reader *fakeSessionReader, _ *fakeClock, service *Service) {
				reader.set(session(models.TaskSessionStateRunning))
				for range 3 {
					service.reconcile(ctx)
				}
			},
			wantDisable: 1, wantEnable: 1, wantSetup: LidSetupReady, wantMarker: true,
		},
		{
			name: "release enables sleep once",
			steps: func(reader *fakeSessionReader, clock *fakeClock, service *Service) {
				reader.set(session(models.TaskSessionStateRunning))
				service.reconcile(ctx)
				reader.set()
				clock.advance(DefaultGraceMinutes*time.Minute + time.Second)
				for range 3 {
					service.reconcile(ctx)
				}
			},
			wantDisable: 1, wantEnable: 2, wantSetup: LidSetupReady,
		},
		{
			name:     "start with a leftover marker enables sleep",
			leftover: true,
			steps: func(_ *fakeSessionReader, _ *fakeClock, service *Service) {
				if err := service.Start(ctx); err != nil {
					t.Fatalf("start: %v", err)
				}
				time.Sleep(20 * time.Millisecond)
			},
			wantEnable: 1, wantSetup: LidSetupReady,
		},
		{
			name:    "sudo failure sets the flag and keeps caffeinate",
			sudoErr: errors.New("sudo: a password is required"),
			steps: func(reader *fakeSessionReader, _ *fakeClock, service *Service) {
				reader.set(session(models.TaskSessionStateRunning))
				for range 3 {
					service.reconcile(ctx)
				}
				response, _ := service.Get(ctx)
				if !response.Status.Active {
					t.Errorf("caffeinate hold lost after sudo failure: %#v", response.Status)
				}
			},
			wantDisable: 1, wantEnable: 1, wantSetup: LidSetupMissing,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			marker := filepath.Join(t.TempDir(), "lid-awake.marker")
			if tc.leftover {
				if err := os.WriteFile(marker, []byte("disablesleep 1\n"), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			runner := &fakeRunner{err: tc.sudoErr}
			reader := &fakeSessionReader{}
			inhibitor := &fakeInhibitor{platform: PlatformDarwin, supported: true}
			clock := newFakeClock()
			service := newTestService(t, reader, inhibitor,
				WithClock(clock.now), WithLidAwake(runner.run, marker))
			if !tc.leftover {
				// Turning stay-awake on with nothing at work runs the
				// start clear-up: one disablesleep 0, counted below.
				if _, err := service.Apply(ctx, Update{Enabled: &enabled}); err != nil {
					t.Fatalf("enable: %v", err)
				}
			}
			tc.steps(reader, clock, service)

			if got := runner.count("1"); got != tc.wantDisable {
				t.Errorf("disablesleep 1 calls = %d, want %d (%v)", got, tc.wantDisable, runner.calls)
			}
			if got := runner.count("0"); got != tc.wantEnable {
				t.Errorf("disablesleep 0 calls = %d, want %d (%v)", got, tc.wantEnable, runner.calls)
			}
			response, err := service.Get(ctx)
			if err != nil {
				t.Fatalf("get: %v", err)
			}
			if response.Status.LidSetup != tc.wantSetup {
				t.Errorf("lid setup = %q, want %q", response.Status.LidSetup, tc.wantSetup)
			}
			if _, err := os.Stat(marker); (err == nil) != tc.wantMarker {
				t.Errorf("marker present = %v, want %v", err == nil, tc.wantMarker)
			}
			service.Stop()
			if tc.sudoErr == nil {
				if _, err := os.Stat(marker); err == nil {
					t.Error("marker left after a clean stop")
				}
				if response, _ := service.Get(ctx); response.Status.LidAwake {
					t.Error("sleep still disabled after a clean stop")
				}
			}
		})
	}
}
