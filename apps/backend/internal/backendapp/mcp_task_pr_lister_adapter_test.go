package backendapp

import (
	"context"
	"testing"
	"time"

	"github.com/kandev/kandev/internal/github"
)

func TestMCPTaskPRListerAdapterCopiesOwnerAndRepo(t *testing.T) {
	ctx := context.Background()
	store := newStatusSummaryTestStore(t)
	pr := &github.TaskPR{
		TaskID: "task-open-panel", RepositoryID: "repo-1", Owner: "owner", Repo: "repo", PRNumber: 7,
		PRURL: "https://example.test/7", State: "open", CreatedAt: time.Now().UTC(),
	}
	if err := store.CreateTaskPR(ctx, pr); err != nil {
		t.Fatalf("CreateTaskPR: %v", err)
	}
	adapter := mcpTaskPRListerAdapter{gh: github.NewService(nil, "", nil, store, nil, nil)}
	got, err := adapter.ListTaskPRsByTaskIDs(ctx, []string{pr.TaskID})
	if err != nil {
		t.Fatalf("ListTaskPRsByTaskIDs: %v", err)
	}
	infos := got[pr.TaskID]
	if len(infos) != 1 || infos[0].Owner != "owner" || infos[0].Repo != "repo" || infos[0].Number != 7 {
		t.Fatalf("adapter infos = %+v, want owner/repo/7", infos)
	}
}
