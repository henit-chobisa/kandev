package statussummary

import (
	"context"
	"testing"

	"github.com/kandev/kandev/internal/events"
	"github.com/kandev/kandev/internal/events/bus"
)

// TestTaskRowDiffCounts pins the line counts a task row shows: one worktree is
// counted once however many sessions report it, and a pull request carries
// its own counts as the provider reports them.
func TestTaskRowDiffCounts(t *testing.T) {
	gitEvent := func(taskID, sessionID, repository string, additions, deletions int) *bus.Event {
		status := map[string]interface{}{"branch_additions": additions, "branch_deletions": deletions}
		if repository != "" {
			status["repository_name"] = repository
		}
		return bus.NewEvent(events.GitEvent, "test", map[string]interface{}{
			"task_id": taskID, "session_id": sessionID, "workspace_id": "workspace-1",
			"task_environment_id": "environment-1", "type": "status_update", "status": status,
		})
	}
	prEvent := func(taskID string, additions, deletions int) *bus.Event {
		return bus.NewEvent(events.GitHubTaskPRUpdated, "test", map[string]interface{}{
			"task_id": taskID, "repository_id": "repo-1", "pr_number": 182, "state": prStateOpen,
			"pr_url": "https://github.com/org/repo/pull/182", "additions": additions, "deletions": deletions,
		})
	}
	rows := []struct {
		name          string
		events        func(taskID string) []*bus.Event
		wantGit       GitSummary
		wantPRNumbers *[2]int
	}{
		{
			name: "two sessions on one unnamed worktree count once",
			events: func(taskID string) []*bus.Event {
				return []*bus.Event{
					gitEvent(taskID, "session-a", "", 30035, 100),
					gitEvent(taskID, "session-b", "", 30035, 100),
				}
			},
			wantGit: GitSummary{Additions: 30035, Deletions: 100},
		},
		{
			name: "a pull request carries its own counts",
			events: func(taskID string) []*bus.Event {
				return []*bus.Event{gitEvent(taskID, "session-a", "", 45000, 900), prEvent(taskID, 11254, 300)}
			},
			wantGit:       GitSummary{Additions: 45000, Deletions: 900},
			wantPRNumbers: &[2]int{11254, 300},
		},
	}
	for _, row := range rows {
		t.Run(row.name, func(t *testing.T) {
			projector, store, _, _, _ := newProjectorTest(t)
			const taskID = "task-diff-counts"
			for _, event := range row.events(taskID) {
				if err := projector.HandleEvent(context.Background(), event); err != nil {
					t.Fatalf("project event: %v", err)
				}
			}
			got := store.summary(taskID)
			if got == nil || got.Git == nil || *got.Git != row.wantGit {
				t.Fatalf("git summary = %+v, want %+v", got.Git, row.wantGit)
			}
			if row.wantPRNumbers == nil {
				return
			}
			pr := got.PullRequest
			if pr == nil || pr.Additions != row.wantPRNumbers[0] || pr.Deletions != row.wantPRNumbers[1] {
				t.Fatalf("pull request = %+v, want additions/deletions %v", pr, *row.wantPRNumbers)
			}
		})
	}
}

// TestRestoredAndLiveObservationOfOneWorktreeCountOnce covers a restart: the
// loader's observation and the next live event describe the same worktree.
func TestRestoredAndLiveObservationOfOneWorktreeCountOnce(t *testing.T) {
	store := newProjectorTestStore()
	store.rows["task-restored"] = &StoredTaskStatusSummary{
		TaskID: "task-restored", WorkspaceID: "workspace-1", Summary: TaskStatusSummary{Revision: 1},
	}
	projector := NewProjector(ProjectorConfig{
		Store: store,
		ResolveWorkspace: func(context.Context, string) (string, error) {
			return "workspace-1", nil
		},
		LoadGitObservations: func(context.Context, string) ([]GitObservation, error) {
			return []GitObservation{{Repository: GitObservationKey(""), Summary: GitSummary{Additions: 30035}}}, nil
		},
	})
	err := projector.HandleEvent(context.Background(), bus.NewEvent(events.GitEvent, "test", map[string]interface{}{
		"task_id": "task-restored", "session_id": "session-a", "workspace_id": "workspace-1",
		"type": "status_update", "status": map[string]interface{}{"branch_additions": 30040},
	}))
	if err != nil {
		t.Fatalf("project event: %v", err)
	}
	if got := store.summary("task-restored"); got == nil || got.Git == nil || got.Git.Additions != 30040 {
		t.Fatalf("git summary = %+v, want the live observation alone (30040)", got)
	}
}
