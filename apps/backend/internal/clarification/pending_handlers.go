package clarification

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"
	"github.com/kandev/kandev/internal/authz"
	taskmodels "github.com/kandev/kandev/internal/task/models"
	"go.uber.org/zap"
)

// pendingListResponse is GET /api/v1/clarification-pending's response
// envelope: every unresolved question bundle of a workspace, one read.
type pendingListResponse struct {
	Bundles []pendingBundleView `json:"bundles"`
}

// pendingBundleView is an Inbox bundle row plus the task's workflow step
// title, which the toast shows beside the task title.
type pendingBundleView struct {
	inboxBundleView
	WorkflowStepName string `json:"workflow_step_name,omitempty"`
}

// httpListPending backs GET /api/v1/clarification-pending. It feeds the
// app-wide question toasts, so unlike the Needs-you Inbox it is not gated by
// a feature flag; it hides what the person dismissed or snoozed in the Inbox.
func (h *Handlers) httpListPending(c *gin.Context) {
	requestCtx := c.Request.Context()
	workspaceID, limit, _, _, ok := h.parseInboxListQuery(c)
	if !ok {
		return
	}
	ctx, cancel := context.WithTimeout(requestCtx, inboxReadTimeout)
	defer cancel()
	if err := h.inboxTasks.AuthorizeWorkspaceScope(ctx, workspaceID, authz.ScopeWorkspaceRead); err != nil {
		if h.respondInboxReadError(c, requestCtx, err) {
			return
		}
		h.respondInboxWorkspaceAuthzError(c, err)
		return
	}
	page, err := h.inboxBundles.ListUnresolvedClarificationBundles(ctx, taskmodels.ListClarificationBundlesOptions{
		Unscoped:    true,
		WorkspaceID: workspaceID,
		Limit:       limit,
		Sidecar:     &taskmodels.ClarificationSidecarFilter{UserID: InboxUserID(ctx), Now: h.now()},
	})
	if err != nil {
		if h.respondInboxReadError(c, requestCtx, err) {
			return
		}
		h.logger.Error("failed to list pending clarification bundles", zap.Error(err))
		respondInboxError(c, http.StatusInternalServerError, errInboxInternal)
		return
	}
	views, err := h.buildInboxBundleViews(ctx, page.Bundles)
	if err != nil {
		if h.respondInboxReadError(c, requestCtx, err) {
			return
		}
		h.logger.Error("failed to hydrate pending clarification bundles", zap.Error(err))
		respondInboxError(c, http.StatusInternalServerError, errInboxInternal)
		return
	}
	stepNames := h.pendingStepNames(ctx, views)
	resp := pendingListResponse{Bundles: make([]pendingBundleView, 0, len(views))}
	for _, view := range views {
		resp.Bundles = append(resp.Bundles, pendingBundleView{
			inboxBundleView:  view,
			WorkflowStepName: stepNames[view.TaskID],
		})
	}
	c.JSON(http.StatusOK, resp)
}

// pendingStepNames maps each bundle's task to the title of the workflow step
// it sits in: one batch task read, then one read per distinct step. A failed
// lookup leaves the name empty rather than failing the list.
func (h *Handlers) pendingStepNames(ctx context.Context, views []inboxBundleView) map[string]string {
	taskIDs := make([]string, 0, len(views))
	seen := make(map[string]struct{}, len(views))
	for _, view := range views {
		if _, ok := seen[view.TaskID]; ok || view.TaskID == "" {
			continue
		}
		seen[view.TaskID] = struct{}{}
		taskIDs = append(taskIDs, view.TaskID)
	}
	names := make(map[string]string, len(taskIDs))
	if len(taskIDs) == 0 {
		return names
	}
	tasks, err := h.inboxTasks.GetTasksByIDs(ctx, taskIDs)
	if err != nil {
		h.logger.Warn("failed to read tasks for pending question step names", zap.Error(err))
		return names
	}
	stepTitles := map[string]string{}
	for _, task := range tasks {
		if task == nil || task.WorkflowStepID == "" {
			continue
		}
		title, ok := stepTitles[task.WorkflowStepID]
		if !ok {
			if step, err := h.inboxTasks.GetWorkflowStep(ctx, task.WorkflowStepID); err == nil && step != nil {
				title = step.Name
			}
			stepTitles[task.WorkflowStepID] = title
		}
		names[task.ID] = title
	}
	return names
}
