package sleepinhibition

import (
	"context"
	"errors"
	"sync"
	"time"

	"github.com/kandev/kandev/internal/common/logger"
	"github.com/kandev/kandev/internal/events"
	"github.com/kandev/kandev/internal/events/bus"
	"github.com/kandev/kandev/internal/orchestrator/sessionstate"
	"github.com/kandev/kandev/internal/task/models"
	"go.uber.org/zap"
)

const defaultReconcileInterval = 30 * time.Second

type Option func(*Service)

func WithReconcileInterval(interval time.Duration) Option {
	return func(service *Service) {
		if interval > 0 {
			service.reconcileInterval = interval
		}
	}
}

type Service struct {
	store     *Store
	sessions  SessionReader
	inhibitor Inhibitor
	eventBus  bus.EventBus
	logger    *logger.Logger

	reconcileInterval time.Duration
	reconcileMu       sync.Mutex
	mu                sync.Mutex
	status            Status
	lease             Lease
	leaseGeneration   uint64
	cancel            context.CancelFunc
	done              chan struct{}
	signal            chan struct{}
	subscription      bus.Subscription
	wg                sync.WaitGroup

	// now is the clock; lastWorkAt is when work was last seen, which starts
	// the grace period. lastWorkAt is read and written under reconcileMu.
	now        func() time.Time
	lastWorkAt time.Time

	// lid disables system sleep while holding, so a closed lid does not
	// sleep the Mac. Nil when not set up (not macOS, or in most tests).
	lid *lidAwake

	// pendingMail lists sessions that hold a queued message. A session waiting
	// for input with mail still owes work, so it keeps the hold. Nil when not
	// set up.
	pendingMail func(ctx context.Context) ([]string, error)
}

// WithPendingMail lets the hold count a waiting session that still has a
// queued message (a question to the Lead, a message to a card) as work owed.
func WithPendingMail(list func(ctx context.Context) ([]string, error)) Option {
	return func(service *Service) { service.pendingMail = list }
}

// WithClock replaces the service clock. Tests use it to step through the
// grace period and the away hold.
func WithClock(now func() time.Time) Option {
	return func(service *Service) {
		if now != nil {
			service.now = now
		}
	}
}

// leaseWatch binds a lease completion channel to the generation that owned it.
// A lease can be released and replaced before its completion notification is
// delivered. The generation prevents that stale notification from clearing the
// replacement lease.
type leaseWatch struct {
	generation uint64
	done       <-chan error
}

func NewService(store *Store, sessions SessionReader, inhibitor Inhibitor, eventBus bus.EventBus, log *logger.Logger, options ...Option) *Service {
	service := &Service{
		store:             store,
		sessions:          sessions,
		inhibitor:         inhibitor,
		eventBus:          eventBus,
		logger:            log,
		reconcileInterval: defaultReconcileInterval,
		status:            statusFor(inhibitor),
		now:               time.Now,
	}
	for _, option := range options {
		option(service)
	}
	return service
}

func (s *Service) Start(ctx context.Context) error {
	if s.store == nil || s.sessions == nil || s.inhibitor == nil || s.eventBus == nil {
		return errors.New("sleep inhibition service dependencies are unavailable")
	}

	s.mu.Lock()
	if s.cancel != nil {
		s.mu.Unlock()
		return nil
	}
	runCtx, cancel := context.WithCancel(ctx)
	s.cancel = cancel
	s.done = make(chan struct{})
	s.signal = make(chan struct{}, 1)
	s.mu.Unlock()

	subscription, err := s.eventBus.Subscribe(events.TaskSessionStateChanged, s.handleSessionEvent)
	if err != nil {
		cancel()
		s.mu.Lock()
		s.cancel = nil
		s.done = nil
		s.signal = nil
		s.mu.Unlock()
		return err
	}

	s.reconcileMu.Lock()
	s.recoverLeftoverLid(runCtx)
	s.reconcileMu.Unlock()

	s.mu.Lock()
	s.subscription = subscription
	done := s.done
	s.wg.Add(1)
	s.mu.Unlock()
	go s.run(runCtx, done)
	s.signalReconcile()
	return nil
}

func (s *Service) Stop() {
	s.mu.Lock()
	cancel := s.cancel
	done := s.done
	subscription := s.subscription
	s.mu.Unlock()
	if subscription != nil {
		_ = subscription.Unsubscribe()
	}
	if cancel != nil {
		cancel()
	}
	if done != nil {
		<-done
	}
	s.wg.Wait()

	s.releaseLease(context.Background())
	// A clean shutdown gives sleep back.
	s.reconcileMu.Lock()
	s.stopLid(context.Background())
	s.reconcileMu.Unlock()
	s.mu.Lock()
	s.cancel = nil
	s.done = nil
	s.signal = nil
	s.subscription = nil
	s.mu.Unlock()
}

func (s *Service) Get(ctx context.Context) (Response, error) {
	settings, err := s.loadSettings(ctx)
	if err != nil {
		if IsInvalidPersisted(err) {
			s.warn("Ignoring invalid persisted task sleep inhibition settings", err)
			settings = Settings{}
		} else {
			return Response{}, err
		}
	}
	s.mu.Lock()
	status := s.status
	s.mu.Unlock()
	return Response{Settings: settings, Status: status}, nil
}

func (s *Service) Update(ctx context.Context, settings Settings) (Response, error) {
	if s.store == nil {
		return Response{}, errors.New("sleep inhibition settings store is unavailable")
	}
	if err := s.store.Save(ctx, settings); err != nil {
		return Response{}, err
	}
	s.reconcile(ctx)
	return s.Get(ctx)
}

// Apply changes some settings and keeps the rest. An away hold starts now
// and lasts AwayMinutes; zero cancels it.
func (s *Service) Apply(ctx context.Context, update Update) (Response, error) {
	if s.store == nil {
		return Response{}, errors.New("sleep inhibition settings store is unavailable")
	}
	settings, err := s.loadSettings(ctx)
	if err != nil {
		if !IsInvalidPersisted(err) {
			return Response{}, err
		}
		settings = Settings{}
	}
	if update.Enabled != nil {
		settings.Enabled = *update.Enabled
	}
	if update.GraceMinutes != nil {
		settings.GraceMinutes = clampMinutes(*update.GraceMinutes, MaxGraceMinutes)
	}
	if update.LidAwake != nil {
		lidAwake := *update.LidAwake
		settings.LidAwake = &lidAwake
	}
	if update.AwayMinutes != nil {
		settings.AwayUntil = nil
		if minutes := clampMinutes(*update.AwayMinutes, MaxAwayMinutes); minutes > 0 {
			until := s.now().UTC().Add(time.Duration(minutes) * time.Minute)
			settings.AwayUntil = &until
		}
	}
	return s.Update(ctx, settings)
}

func clampMinutes(minutes, limit int) int {
	if minutes < 0 {
		return 0
	}
	if minutes > limit {
		return limit
	}
	return minutes
}

func (s *Service) handleSessionEvent(context.Context, *bus.Event) error {
	s.signalReconcile()
	return nil
}

func (s *Service) signalReconcile() {
	s.mu.Lock()
	signal := s.signal
	s.mu.Unlock()
	if signal == nil {
		return
	}
	select {
	case signal <- struct{}{}:
	default:
	}
}

func (s *Service) run(ctx context.Context, done chan struct{}) {
	defer s.wg.Done()
	defer close(done)
	ticker := time.NewTicker(s.reconcileInterval)
	defer ticker.Stop()
	var watch leaseWatch
	for {
		watch = s.reconcile(ctx)
		select {
		case <-ctx.Done():
			return
		case <-s.signalChannel():
		case <-ticker.C:
		case err, ok := <-watch.done:
			s.handleLeaseExit(watch, err, ok)
		}
	}
}

func (s *Service) signalChannel() <-chan struct{} {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.signal
}

func (s *Service) reconcile(ctx context.Context) leaseWatch {
	s.reconcileMu.Lock()
	defer s.reconcileMu.Unlock()

	settings, err := s.loadSettings(ctx)
	if err != nil {
		if IsInvalidPersisted(err) {
			s.warn("Ignoring invalid persisted task sleep inhibition settings", err)
			settings = Settings{}
		} else {
			s.warn("Unable to load task sleep inhibition settings", err)
			return s.currentLeaseWatch()
		}
	}

	now := s.now()
	away := settings.AwayUntil != nil && now.Before(*settings.AwayUntil)
	if !settings.Enabled {
		s.lastWorkAt = time.Time{}
	}
	if !settings.Enabled && !away {
		s.clearLeaseStatus(ctx)
		s.reconcileLid(ctx, false, false, settings)
		return leaseWatch{}
	}

	if !s.probeCapability(ctx) {
		return s.currentLeaseWatch()
	}

	reason, until, err := s.holdReason(ctx, settings, now, away)
	if err != nil {
		s.warn("Unable to read active task sessions for sleep inhibition", err)
		return s.currentLeaseWatch()
	}

	if reason == "" {
		s.clearLeaseStatus(ctx)
		s.reconcileLid(ctx, false, true, settings)
		return leaseWatch{}
	}
	s.reconcileLid(ctx, true, true, settings)
	s.setStatus(func(status *Status) {
		status.Reason = reason
		status.HoldUntil = until
	})

	s.mu.Lock()
	lease := s.lease
	s.mu.Unlock()
	if lease != nil {
		s.setStatus(func(status *Status) {
			status.Active = true
			status.Issue = ""
		})
		return s.currentLeaseWatch()
	}

	if !s.inhibitor.Supported() {
		s.setStatus(func(status *Status) {
			status.Active = false
			status.Issue = IssueUnsupportedPlatform
		})
		return leaseWatch{}
	}

	lease, err = s.inhibitor.Acquire(ctx)
	if err != nil {
		issue := IssueFromError(err)
		s.warn("Unable to acquire task sleep inhibition", err, zap.String("issue", string(issue)))
		s.setStatus(func(status *Status) {
			status.Active = false
			status.Issue = issue
		})
		return leaseWatch{}
	}
	s.mu.Lock()
	s.lease = lease
	s.leaseGeneration++
	generation := s.leaseGeneration
	s.mu.Unlock()
	s.setStatus(func(status *Status) {
		status.Active = true
		status.Issue = ""
	})
	return leaseWatch{generation: generation, done: lease.Done()}
}

type capabilityProber interface {
	Probe(context.Context) error
}

func (s *Service) probeCapability(ctx context.Context) bool {
	prober, ok := s.inhibitor.(capabilityProber)
	if !ok {
		return true
	}
	if err := prober.Probe(ctx); err != nil {
		s.mu.Lock()
		lease := s.lease
		s.mu.Unlock()
		if lease == nil {
			s.setStatus(func(status *Status) {
				status.Active = false
				status.Issue = IssueFromError(err)
			})
		}
		s.warn("Unable to probe task sleep inhibition service", err)
		return false
	}
	return true
}

// holdReason decides whether the Mac is held awake and why: work (a running
// or starting session, a lead's or a card's alike), an away hold, or the
// grace period after the last work. An idle lead whose cards wait in Review,
// Backlog or on blockers is not work, so the Mac is never held awake forever.
// Callers hold reconcileMu.
func (s *Service) holdReason(ctx context.Context, settings Settings, now time.Time, away bool) (HoldReason, *time.Time, error) {
	if settings.Enabled {
		working, err := s.hasWorkingSession(ctx)
		if err != nil {
			return "", nil, err
		}
		if working {
			s.lastWorkAt = now
			return HoldWork, nil, nil
		}
	}
	if away {
		until := *settings.AwayUntil
		return HoldAway, &until, nil
	}
	if settings.Enabled && !s.lastWorkAt.IsZero() {
		until := s.lastWorkAt.Add(settings.Grace())
		if now.Before(until) {
			return HoldGrace, &until, nil
		}
		s.lastWorkAt = time.Time{}
	}
	return "", nil, nil
}

func (s *Service) clearLeaseStatus(ctx context.Context) {
	s.releaseLease(ctx)
	s.setStatus(func(status *Status) {
		status.Active = false
		status.Reason = ""
		status.HoldUntil = nil
		if status.Supported {
			status.Issue = ""
		} else {
			status.Issue = IssueUnsupportedPlatform
		}
	})
}

func (s *Service) hasWorkingSession(ctx context.Context) (bool, error) {
	sessions, err := s.sessions.ListActiveTaskSessions(ctx)
	if err != nil {
		return false, err
	}
	var waiting []*models.TaskSession
	for _, session := range sessions {
		if session == nil {
			continue
		}
		if sessionstate.IsWorking(session.State) {
			return true, nil
		}
		if session.State == models.TaskSessionStateWaitingForInput {
			waiting = append(waiting, session)
		}
	}
	return s.anyWaitingSessionHasMail(ctx, waiting), nil
}

// anyWaitingSessionHasMail reports a waiting session with a queued message:
// the session is idle only until its mail is delivered, so the Mac must not
// sleep before then. A failed lookup never releases the hold by itself.
func (s *Service) anyWaitingSessionHasMail(ctx context.Context, waiting []*models.TaskSession) bool {
	if s.pendingMail == nil || len(waiting) == 0 {
		return false
	}
	ids, err := s.pendingMail(ctx)
	if err != nil {
		s.warn("Unable to read sessions with queued messages for sleep inhibition", err)
		return false
	}
	pending := make(map[string]struct{}, len(ids))
	for _, id := range ids {
		pending[id] = struct{}{}
	}
	for _, session := range waiting {
		if _, ok := pending[session.ID]; ok {
			return true
		}
	}
	return false
}

func (s *Service) currentLeaseWatch() leaseWatch {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.lease == nil {
		return leaseWatch{}
	}
	return leaseWatch{generation: s.leaseGeneration, done: s.lease.Done()}
}

func (s *Service) handleLeaseExit(watch leaseWatch, err error, ok bool) {
	s.mu.Lock()
	if s.lease == nil || watch.generation != s.leaseGeneration {
		s.mu.Unlock()
		return
	}
	lease := s.lease
	s.lease = nil
	s.leaseGeneration++
	s.status.Active = false
	switch {
	case err != nil:
		s.status.Issue = IssueFromError(err)
	case ok:
		s.status.Issue = IssueRequestFailed
	default:
		s.status.Issue = IssueRequestFailed
	}
	s.mu.Unlock()
	if releaseErr := lease.Release(); releaseErr != nil {
		s.warn("Unable to release ended task sleep inhibition lease", releaseErr)
	}
	if err != nil {
		s.warn("Task sleep inhibition lease ended unexpectedly", err)
	}
	s.signalReconcile()
}

func (s *Service) releaseLease(ctx context.Context) {
	s.mu.Lock()
	lease := s.lease
	if lease != nil {
		s.lease = nil
		s.leaseGeneration++
	}
	s.mu.Unlock()
	if lease == nil {
		return
	}
	if err := lease.Release(); err != nil {
		s.warn("Unable to release task sleep inhibition", err)
	}
	_ = ctx
}

func (s *Service) setStatus(update func(*Status)) {
	s.mu.Lock()
	defer s.mu.Unlock()
	update(&s.status)
}

func (s *Service) loadSettings(ctx context.Context) (Settings, error) {
	if s.store == nil {
		return Settings{}, errors.New("sleep inhibition settings store is unavailable")
	}
	return s.store.Load(ctx)
}

func (s *Service) warn(message string, err error, fields ...zap.Field) {
	if s.logger == nil {
		return
	}
	if err != nil {
		fields = append([]zap.Field{zap.Error(err)}, fields...)
	}
	s.logger.Warn(message, fields...)
}

func statusFor(inhibitor Inhibitor) Status {
	if inhibitor == nil {
		return Status{Platform: PlatformOther, Supported: false}
	}
	status := Status{Platform: inhibitor.Platform(), Supported: inhibitor.Supported()}
	if !status.Supported {
		status.Issue = IssueUnsupportedPlatform
	}
	return status
}
