package sqlite

import (
	"context"
	"testing"
	"time"

	"github.com/kandev/kandev/internal/task/models"
)

// Repo command columns on repository_scripts: legacy rows read as published,
// and every new column round-trips through create and update.
func TestRepositoryScriptCommandColumns(t *testing.T) {
	repo := newRepoForEntityTests(t)
	ctx := context.Background()
	seedWorkspace(t, repo, "ws-cmds")
	if err := repo.CreateRepository(ctx, &models.Repository{ID: "repo-cmds", WorkspaceID: "ws-cmds", Name: "repo"}); err != nil {
		t.Fatalf("CreateRepository: %v", err)
	}
	// A row written before the migration's defaults existed: every new column NULL.
	now := time.Now().UTC()
	if _, err := repo.db.ExecContext(ctx, `INSERT INTO repository_scripts
		(id, repository_id, name, command, position, path, when_to_use, check_command, status, created_by_task_id, fail_count, stale, created_at, updated_at)
		VALUES ('legacy', 'repo-cmds', 'Tip gates', 'make gates', 0, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?)`, now, now); err != nil {
		t.Fatalf("insert legacy row: %v", err)
	}

	tests := []struct {
		name  string
		setup func() string
		want  models.RepositoryScript
	}{
		{
			name:  "legacy row reads as published with empty command fields",
			setup: func() string { return "legacy" },
			want:  models.RepositoryScript{Name: "Tip gates", Command: "make gates", Status: models.RepositoryScriptStatusPublished},
		},
		{
			name: "human-created script without status is published",
			setup: func() string {
				s := &models.RepositoryScript{ID: "human", RepositoryID: "repo-cmds", Name: "Dev", Command: "npm run dev"}
				if err := repo.CreateRepositoryScript(ctx, s); err != nil {
					t.Fatalf("create: %v", err)
				}
				return s.ID
			},
			want: models.RepositoryScript{Name: "Dev", Command: "npm run dev", Status: models.RepositoryScriptStatusPublished},
		},
		{
			name: "agent draft round-trips every command column",
			setup: func() string {
				s := &models.RepositoryScript{ID: "draft", RepositoryID: "repo-cmds", Name: "DB up", Command: "make db-up",
					Path: "apps/backend", WhenToUse: "before tests", CheckCommand: "pg_isready",
					Status: models.RepositoryScriptStatusDraft, CreatedByTaskID: "task-1"}
				if err := repo.CreateRepositoryScript(ctx, s); err != nil {
					t.Fatalf("create: %v", err)
				}
				return s.ID
			},
			want: models.RepositoryScript{Name: "DB up", Command: "make db-up", Path: "apps/backend", WhenToUse: "before tests",
				CheckCommand: "pg_isready", Status: models.RepositoryScriptStatusDraft, CreatedByTaskID: "task-1"},
		},
		{
			name: "update writes status, fail count and stale but keeps the creating task",
			setup: func() string {
				s, err := repo.GetRepositoryScript(ctx, "draft")
				if err != nil {
					t.Fatalf("get: %v", err)
				}
				s.Status, s.FailCount, s.Stale, s.CreatedByTaskID = models.RepositoryScriptStatusPublished, 2, true, "other-task"
				if err := repo.UpdateRepositoryScript(ctx, s); err != nil {
					t.Fatalf("update: %v", err)
				}
				return s.ID
			},
			want: models.RepositoryScript{Name: "DB up", Command: "make db-up", Path: "apps/backend", WhenToUse: "before tests",
				CheckCommand: "pg_isready", Status: models.RepositoryScriptStatusPublished, CreatedByTaskID: "task-1", FailCount: 2, Stale: true},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			id := tt.setup()
			got, err := repo.GetRepositoryScript(ctx, id)
			if err != nil {
				t.Fatalf("get: %v", err)
			}
			listed, err := repo.ListRepositoryScripts(ctx, "repo-cmds")
			if err != nil {
				t.Fatalf("list: %v", err)
			}
			var fromList *models.RepositoryScript
			for _, s := range listed {
				if s.ID == id {
					fromList = s
				}
			}
			for _, s := range []*models.RepositoryScript{got, fromList} {
				if s == nil {
					t.Fatalf("script %s missing from list", id)
				}
				if s.Name != tt.want.Name || s.Command != tt.want.Command || s.Path != tt.want.Path ||
					s.WhenToUse != tt.want.WhenToUse || s.CheckCommand != tt.want.CheckCommand || s.Status != tt.want.Status ||
					s.CreatedByTaskID != tt.want.CreatedByTaskID || s.FailCount != tt.want.FailCount || s.Stale != tt.want.Stale {
					t.Fatalf("script = %+v, want %+v", *s, tt.want)
				}
			}
		})
	}
}
