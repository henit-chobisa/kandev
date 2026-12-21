package orchestrator

import (
	"context"
	"errors"
	"fmt"
	"sync/atomic"
	"time"

	"go.uber.org/zap"

	"github.com/kandev/kandev/internal/orchestrator/messagequeue"
)

// ErrPeerInterruptNotDelivered reports that an interrupt message did not reach
// the target agent. The message is never left in the queue for a later drain.
var ErrPeerInterruptNotDelivered = errors.New("interrupt message was not delivered")

const (
	// peerInterruptCallerWait bounds how long the sender waits for the answer.
	peerInterruptCallerWait = 2 * time.Minute
	// peerInterruptOwnerWait bounds how long delivery keeps trying after the
	// sender stopped waiting; past it the entry is removed from the queue.
	peerInterruptOwnerWait = 5 * time.Minute
	// peerInterruptMaxAttempts counts cut-and-dispatch attempts, not waits.
	peerInterruptMaxAttempts = 5
	peerInterruptRetryDelay  = 250 * time.Millisecond
	peerInterruptPollDelay   = 500 * time.Millisecond
)

// peerInterruptWait follows one interrupt entry from its queue insert until the
// agent accepts its prompt. Every dispatch of the entry (by the interrupt or by
// any drain) adds to inflight and signals false when it ends; provider
// acceptance or a dispatch that finished without error signals true.
type peerInterruptWait struct {
	events   chan bool
	inflight atomic.Int32
}

func newPeerInterruptWait() *peerInterruptWait {
	return &peerInterruptWait{events: make(chan bool, 16)}
}

func (w *peerInterruptWait) signal(accepted bool) {
	select {
	case w.events <- accepted:
	default:
	}
}

func (s *Service) peerInterruptWaitFor(entryID string) *peerInterruptWait {
	if entryID == "" {
		return nil
	}
	value, ok := s.peerInterruptWaits.Load(entryID)
	if !ok {
		return nil
	}
	wait, _ := value.(*peerInterruptWait)
	return wait
}

// beginPeerInterruptDispatch is called before a queued entry's worker starts.
// The returned func must run when that worker returns.
func (s *Service) beginPeerInterruptDispatch(entryID string) func() {
	wait := s.peerInterruptWaitFor(entryID)
	if wait == nil {
		return func() {}
	}
	wait.inflight.Add(1)
	return func() {
		wait.inflight.Add(-1)
		wait.signal(false)
	}
}

func (s *Service) notifyPeerInterruptAccepted(entryID string) {
	if wait := s.peerInterruptWaitFor(entryID); wait != nil {
		wait.signal(true)
	}
}

// DeliverPeerMessageNow queues prompt, cuts the target's current turn and
// returns only when the agent accepted the prompt as its next turn. When a
// dispatch attempt ends without acceptance (a newer dispatch superseded it, the
// agent restarted, a cancel raced it) the entry is cut in again. When delivery
// cannot happen the entry is removed from the queue and an error wrapping
// ErrPeerInterruptNotDelivered is returned: an interrupt never stays queued.
func (s *Service) DeliverPeerMessageNow(
	ctx context.Context,
	identity messagequeue.QueueSessionIdentity,
	prompt string,
	metadata map[string]interface{},
) (*messagequeue.QueuedMessage, error) {
	wait := newPeerInterruptWait()
	queued, _, err := s.queueAndInterruptForPeerMessage(ctx, identity, prompt, metadata, wait)
	if queued == nil {
		if err == nil {
			err = errors.New("message queue returned no entry")
		}
		return nil, err
	}
	if err != nil {
		s.logger.Warn("first interrupt attempt failed; retrying",
			zap.String("session_id", identity.SessionID),
			zap.String("queue_id", queued.ID),
			zap.Error(err))
	}

	result := make(chan error, 1)
	ownerCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), peerInterruptOwnerWait)
	go func() {
		defer cancel()
		defer s.peerInterruptWaits.CompareAndDelete(queued.ID, wait)
		result <- s.ensurePeerInterruptDelivered(ownerCtx, identity, queued.ID, wait)
	}()

	timer := time.NewTimer(peerInterruptCallerWait)
	defer timer.Stop()
	select {
	case deliveryErr := <-result:
		return queued, deliveryErr
	case <-timer.C:
	case <-ctx.Done():
	}
	return queued, fmt.Errorf("%w: delivery was not confirmed within %s; "+
		"Kandev keeps trying and removes the message from the queue if it cannot be delivered",
		ErrPeerInterruptNotDelivered, peerInterruptCallerWait)
}

type peerInterruptEntryState int

const (
	peerInterruptEntryGone peerInterruptEntryState = iota
	peerInterruptEntryQueued
	peerInterruptEntryDispatching
)

func (s *Service) ensurePeerInterruptDelivered(
	ctx context.Context,
	identity messagequeue.QueueSessionIdentity,
	entryID string,
	wait *peerInterruptWait,
) error {
	attempts := 1
	var lastErr error
	for {
		accepted, waited, err := s.awaitPeerInterruptEvent(ctx, wait)
		if accepted {
			return nil
		}
		if err != nil {
			return s.dropUndeliveredPeerInterrupt(identity, entryID, errors.Join(lastErr, err))
		}
		if waited {
			continue
		}
		state, err := s.peerInterruptEntryStateOf(ctx, identity, entryID)
		if err != nil {
			return s.dropUndeliveredPeerInterrupt(identity, entryID, err)
		}
		switch state {
		case peerInterruptEntryDispatching:
			if err := sleepContext(ctx, peerInterruptPollDelay); err != nil {
				return s.dropUndeliveredPeerInterrupt(identity, entryID, err)
			}
			continue
		case peerInterruptEntryGone:
			return fmt.Errorf("%w: the message left the queue without a confirmed delivery", ErrPeerInterruptNotDelivered)
		}
		if attempts >= peerInterruptMaxAttempts {
			return s.dropUndeliveredPeerInterrupt(identity, entryID, lastErr)
		}
		if err := sleepContext(ctx, time.Duration(attempts)*peerInterruptRetryDelay); err != nil {
			return s.dropUndeliveredPeerInterrupt(identity, entryID, err)
		}
		deferred, err := s.retryPeerInterrupt(ctx, identity, entryID)
		if errors.Is(err, messagequeue.ErrSessionIdentityMismatch) {
			return s.dropUndeliveredPeerInterrupt(identity, entryID, err)
		}
		if !deferred {
			attempts++
			lastErr = err
		}
		if err != nil {
			s.logger.Warn("interrupt delivery attempt failed; retrying",
				zap.String("session_id", identity.SessionID),
				zap.String("queue_id", entryID),
				zap.Int("attempt", attempts),
				zap.Error(err))
		}
	}
}

// awaitPeerInterruptEvent consumes one pending event, or blocks for one while a
// dispatch of the entry is running. waited reports that an event was consumed.
func (s *Service) awaitPeerInterruptEvent(ctx context.Context, wait *peerInterruptWait) (accepted, waited bool, err error) {
	select {
	case accepted := <-wait.events:
		return accepted, true, nil
	default:
	}
	if wait.inflight.Load() == 0 {
		return false, false, nil
	}
	select {
	case accepted := <-wait.events:
		return accepted, true, nil
	case <-ctx.Done():
		return false, false, ctx.Err()
	}
}

// peerInterruptEntryStateOf reads, under the session guard every take holds,
// whether the entry is still queued, owned by a dispatch, or gone.
func (s *Service) peerInterruptEntryStateOf(
	ctx context.Context,
	identity messagequeue.QueueSessionIdentity,
	entryID string,
) (peerInterruptEntryState, error) {
	guard, err := s.lockCancelInFlightGuardWithContext(ctx, identity.SessionID)
	if err != nil {
		return peerInterruptEntryGone, err
	}
	defer guard.release()
	queued, err := s.peerInterruptEntryQueuedLocked(ctx, identity, entryID)
	if err != nil {
		return peerInterruptEntryGone, err
	}
	if queued {
		return peerInterruptEntryQueued, nil
	}
	if s.queuedDispatchReservationForEntry(identity.SessionID, entryID) != nil {
		return peerInterruptEntryDispatching, nil
	}
	return peerInterruptEntryGone, nil
}

func (s *Service) peerInterruptEntryQueuedLocked(
	ctx context.Context,
	identity messagequeue.QueueSessionIdentity,
	entryID string,
) (bool, error) {
	status, err := s.messageQueue.Snapshot(ctx, identity)
	if err != nil {
		return false, err
	}
	for _, entry := range status.Entries {
		if entry.ID == entryID {
			return true, nil
		}
	}
	return false, nil
}

// retryPeerInterrupt cuts the current turn again and takes the entry. It
// defers (deferred=true) while another source owns the session: a user cancel,
// a steer, or another message's dispatch that the agent has not accepted yet.
// Cutting that dispatch would only push the other message back to the queue.
func (s *Service) retryPeerInterrupt(
	ctx context.Context,
	identity messagequeue.QueueSessionIdentity,
	entryID string,
) (deferred bool, err error) {
	sessionID := identity.SessionID
	guard, err := s.lockCancelInFlightGuardWithContext(ctx, sessionID)
	if err != nil {
		return false, err
	}
	defer guard.release()
	if s.currentCancellation(sessionID) != nil {
		guard.unlock()
		return true, s.waitForCancelInFlight(ctx, sessionID)
	}
	if s.isSteerInFlight(sessionID) ||
		(s.hasUnacceptedQueuedDispatch(sessionID) && s.queuedDispatchReservationForEntry(sessionID, entryID) == nil) {
		return true, nil
	}
	session, err := s.repo.GetTaskSession(ctx, sessionID)
	if err != nil {
		return false, err
	}
	if session == nil || session.QueueIncarnationID != identity.SessionIncarnationID {
		return false, messagequeue.ErrSessionIdentityMismatch
	}
	if s.checkSessionPromptable(identity.TaskID, sessionID, session.State) == nil {
		_, err = s.takeAndDispatchEntryLocked(ctx, identity, entryID)
		return false, err
	}
	_, err = s.cancelAndTakeForPeerMessage(ctx, identity, entryID, guard.unlock, guard.relockWithContext)
	return false, err
}

// dropUndeliveredPeerInterrupt removes the entry so it can never be delivered
// later by an ordinary drain, and returns the caller's error.
func (s *Service) dropUndeliveredPeerInterrupt(
	identity messagequeue.QueueSessionIdentity,
	entryID string,
	cause error,
) error {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	notDelivered := fmt.Errorf("%w: %w", ErrPeerInterruptNotDelivered, cause)
	if cause == nil {
		notDelivered = fmt.Errorf("%w after %d attempts", ErrPeerInterruptNotDelivered, peerInterruptMaxAttempts)
	}
	guard, err := s.lockCancelInFlightGuardWithContext(ctx, identity.SessionID)
	if err != nil {
		return errors.Join(notDelivered, err)
	}
	defer guard.release()
	if s.queuedDispatchReservationForEntry(identity.SessionID, entryID) != nil {
		return fmt.Errorf("%w; a dispatch of it is still running", notDelivered)
	}
	if _, err := s.messageQueue.RemoveEntryForSession(ctx, identity, entryID); err != nil {
		s.logger.Warn("failed to remove undelivered interrupt message from the queue",
			zap.String("session_id", identity.SessionID),
			zap.String("queue_id", entryID),
			zap.Error(err))
	}
	s.publishQueueStatusEventForIdentity(ctx, identity)
	s.logger.Warn("interrupt message not delivered; removed from the queue",
		zap.String("session_id", identity.SessionID),
		zap.String("queue_id", entryID),
		zap.Error(notDelivered))
	return notDelivered
}

func sleepContext(ctx context.Context, d time.Duration) error {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-timer.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}
