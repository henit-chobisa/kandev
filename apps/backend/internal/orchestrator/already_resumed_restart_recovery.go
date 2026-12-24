package orchestrator

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"time"

	agentruntime "github.com/kandev/kandev/internal/agent/runtime"
	"github.com/kandev/kandev/internal/task/repository"
)

type alreadyResumedDeliveryReconciler interface {
	ReconcileAlreadyResumedDelivery(context.Context, agentruntime.AgentDeliveryRecoveryIdentity, string) (bool, error)
}

func (s *Service) finishAlreadyResumedRestartRecovery(ctx context.Context, inputs *silentRestoreInputs) (bool, error) {
	if inputs.recovery.HistoryGap != nil {
		return false, nil
	}
	manager, ok := s.agentManager.(alreadyResumedDeliveryReconciler)
	if !ok {
		return false, nil
	}
	releaseRoute := s.acquireSessionRouteOperationLock(inputs.session.ID)
	defer releaseRoute()
	releaseLifecycle := s.acquireSessionLifecycleLock(inputs.session.ID)
	defer releaseLifecycle()
	ownerCtx, err := s.revalidateSilentRestoreInputs(ctx, inputs, inputs.checkpoint)
	if err != nil {
		return false, err
	}
	if err := s.pauseSilentRestoreQueue(ownerCtx, inputs.task.ID, inputs.session.ID); err != nil {
		return false, err
	}
	if err := s.validateSoleRestartRecoveryBlock(ownerCtx, inputs); err != nil {
		return false, err
	}
	recovery := inputs.recovery
	identity := agentruntime.AgentDeliveryRecoveryIdentity{TaskID: inputs.task.ID, SessionID: recovery.SessionID,
		ExecutionID: recovery.AgentExecutionID, OriginalRuntime: recovery.OriginalRuntime,
		IncarnationID: recovery.IncarnationID, HarnessGeneration: uint64(recovery.HarnessGeneration),
		SubmissionID: recovery.SubmissionID, StreamID: recovery.StreamID, PromptGeneration: recovery.PromptGeneration}
	restored, err := manager.ReconcileAlreadyResumedDelivery(ownerCtx, identity, inputs.generation.NativeSessionID)
	if err != nil || !restored {
		return false, err
	}
	if _, err := s.revalidateSilentRestoreInputs(ownerCtx, inputs, inputs.checkpoint); err != nil {
		return false, err
	}
	err = s.resolveRestartRecoveryBlock(ownerCtx, inputs)
	return err == nil, err
}

// resolveRestartRecoveryBlock settles the restart block the way a person's
// Resume does, and tells the session's viewers.
func (s *Service) resolveRestartRecoveryBlock(ctx context.Context, inputs *silentRestoreInputs) error {
	blocks, ok := s.repo.(sessionRecoveryBlockStore)
	if !ok {
		return errors.New("restart recovery block store is unavailable")
	}
	changed, handled, err := s.resolveNativeDeliveryBlock(ctx, inputs.block, time.Now().UTC())
	if !handled {
		changed, err = blocks.ResolveSessionRecoveryBlock(ctx, inputs.block.ID, "resume", time.Now().UTC())
	}
	if err == nil && !changed {
		err = errors.New("restart recovery block changed before resolution")
	}
	if err == nil {
		if session, readErr := s.repo.GetTaskSession(ctx, inputs.session.ID); readErr == nil && session != nil {
			s.publishTaskSessionStateChanged(ctx, session.TaskID, session.ID, inputs.session.State, session.State, session.ErrorMessage, &session.UpdatedAt, session)
		}
	}
	return err
}

// finishTranscriptProvenRestartRecovery settles a restart block with no person
// when Claude's own transcript shows the interrupted prompt did arrive, so
// there is nothing left to replay.
func (s *Service) finishTranscriptProvenRestartRecovery(ctx context.Context, inputs *silentRestoreInputs) (bool, error) {
	if inputs.recovery.HistoryGap != nil || !s.claudeTranscriptHoldsInterruptedPrompt(ctx, inputs) {
		return false, nil
	}
	releaseRoute := s.acquireSessionRouteOperationLock(inputs.session.ID)
	defer releaseRoute()
	releaseLifecycle := s.acquireSessionLifecycleLock(inputs.session.ID)
	defer releaseLifecycle()
	ownerCtx, err := s.revalidateSilentRestoreInputs(ctx, inputs, inputs.checkpoint)
	if err != nil {
		return false, err
	}
	if err := s.validateSoleRestartRecoveryBlock(ownerCtx, inputs); err != nil {
		return false, err
	}
	err = s.resolveRestartRecoveryBlock(ownerCtx, inputs)
	return err == nil, err
}

func (s *Service) claudeTranscriptHoldsInterruptedPrompt(ctx context.Context, inputs *silentRestoreInputs) bool {
	submissions, ok := s.repo.(repository.AgentDeliveryRepository)
	if !ok {
		return false
	}
	submission, err := submissions.GetAgentDeliverySubmission(ctx, inputs.recovery.SubmissionID)
	if err != nil || submission == nil {
		return false
	}
	var prompt struct {
		Text string `json:"text"`
	}
	if json.Unmarshal(submission.Payload, &prompt) != nil {
		return false
	}
	return claudeTranscriptHoldsPrompt(s.claudeProjectsRoot(), inputs.generation.NativeSessionID, prompt.Text, submission.CreatedAt)
}

func (s *Service) claudeProjectsRoot() string {
	if s.claudeProjectsDir != "" {
		return s.claudeProjectsDir
	}
	home, _ := os.UserHomeDir()
	return filepath.Join(home, ".claude", "projects")
}

func (s *Service) validateSoleRestartRecoveryBlock(ctx context.Context, inputs *silentRestoreInputs) error {
	list, ok := s.repo.(repository.SessionRecoveryBlockListRepository)
	if !ok {
		return errors.New("restart recovery block inventory is unavailable")
	}
	open, err := list.ListOpenSessionRecoveryBlocks(ctx, inputs.session.ID, inputs.recovery.IncarnationID, inputs.recovery.HarnessGeneration)
	if err != nil {
		return err
	}
	if len(open) != 1 || open[0].ID != inputs.block.ID {
		return errors.New("independent restart recovery block remains open")
	}
	return nil
}
