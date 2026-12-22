package clarification

import (
	"net/http"
	"testing"
	"time"

	taskmodels "github.com/kandev/kandev/internal/task/models"
	userstore "github.com/kandev/kandev/internal/user/store"
	wfmodels "github.com/kandev/kandev/internal/workflow/models"
)

func TestHttpListPending_ListsWorkspaceBundlesThroughInboxSidecar(t *testing.T) {
	createdAt := testInboxNow.Add(-time.Minute)
	msgs := map[string][]*taskmodels.Message{
		"p1": {{
			ID: "m1", TaskSessionID: "s1", TaskID: "t1", CreatedAt: createdAt,
			Metadata: map[string]any{"pending_id": "p1", "question_id": "q1"},
		}},
	}
	bundles := &fakeInboxBundleStore{page: &taskmodels.ClarificationBundlePage{
		Bundles: []taskmodels.ClarificationBundleSummary{
			{PendingID: "p1", TaskID: "t1", SessionID: "s1", CreatedAt: createdAt},
		},
	}}
	tasks := &fakeInboxTasks{tasks: map[string]*taskmodels.Task{
		"t1": {ID: "t1", Title: "Fix the thing", WorkflowStepID: "st1"},
	}}
	h := newInboxTestHandler(t, msgs, alwaysAllowAuthorizer{}, tasks, bundles)
	h.inboxTasks = &fakeInboxTasksWithWorkflow{
		fakeInboxTasks: tasks,
		steps:          map[string]*wfmodels.WorkflowStep{"st1": {ID: "st1", Name: "Deep dives"}},
	}

	rec := runInboxGet(h, "/api/v1/clarification-pending?workspace_id=w1", h.httpListPending)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200: %s", rec.Code, rec.Body.String())
	}
	// The store test (clarification_inbox_sidecar_test.go) pins what the
	// filter hides: dismissed and still-snoozed bundles, never expired snoozes.
	wantSidecar := taskmodels.ClarificationSidecarFilter{UserID: userstore.DefaultUserID, Now: testInboxNow}
	if got := bundles.lastOpts.Sidecar; got == nil || *got != wantSidecar {
		t.Fatalf("sidecar filter = %+v, want the Inbox's %+v", got, wantSidecar)
	}
	if bundles.lastOpts.WorkspaceID != "w1" {
		t.Fatalf("workspace filter = %q, want w1", bundles.lastOpts.WorkspaceID)
	}
	var resp pendingListResponse
	decodeInboxBody(t, rec, &resp)
	if len(resp.Bundles) != 1 || resp.Bundles[0].TaskTitle != "Fix the thing" || len(resp.Bundles[0].Messages) != 1 {
		t.Fatalf("unexpected bundles: %+v", resp.Bundles)
	}
	if resp.Bundles[0].WorkflowStepName != "Deep dives" {
		t.Fatalf("workflow_step_name = %q, want Deep dives", resp.Bundles[0].WorkflowStepName)
	}
}
