package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/kandev/kandev/internal/task/models"
	"github.com/kandev/kandev/internal/task/service"
	"github.com/stretchr/testify/require"
)

// GET /api/v1/tasks/:id/spec-files serves core.md and T<n>.md from the folder
// the task's own description names, and nothing outside it.
func TestHTTPListTaskSpecFiles(t *testing.T) {
	gin.SetMode(gin.TestMode)
	home := t.TempDir()
	t.Setenv("HOME", home)
	spec := filepath.Join(home, "spec")
	outside := filepath.Join(home, "secret.md")
	writeSpecTestFile(t, outside, "# secret")
	writeSpecTestFile(t, filepath.Join(spec, "core.md"), "# Core title")
	writeSpecTestFile(t, filepath.Join(spec, "T10.md"), "# T10 — Ten")
	writeSpecTestFile(t, filepath.Join(spec, "T2.md"), "# T2 — Two")
	writeSpecTestFile(t, filepath.Join(spec, "human.md"), "# not a spec file")
	writeSpecTestFile(t, filepath.Join(spec, "T3.txt"), "not markdown")
	require.NoError(t, os.Symlink(outside, filepath.Join(spec, "T4.md")))

	tests := []struct {
		name        string
		description string
		wantFolder  string
		wantFiles   []string
	}{
		{"absolute path", "Build it.\nSpec: " + spec + "\n", spec, []string{"core.md", "T2.md", "T10.md"}},
		{"home path in backticks", "Spec: `~/spec`", spec, []string{"core.md", "T2.md", "T10.md"}},
		{"no spec line", "Just a task", "", []string{}},
		{"relative path is ignored", "Spec: spec", "", []string{}},
		{"traversal stays a folder of its own", "Spec: " + spec + "/../spec/T2.md/..", spec, []string{"core.md", "T2.md", "T10.md"}},
		{"missing folder", "Spec: " + filepath.Join(home, "nope"), filepath.Join(home, "nope"), []string{}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			repo := &moveTaskConflictRepo{task: &models.Task{ID: "task-1", Description: tt.description}}
			log := newTestLogger(t)
			h := &TaskHandlers{
				service: service.NewService(service.Repos{Tasks: repo, TaskRepos: repo}, nil, log, service.RepositoryDiscoveryConfig{}),
				logger:  log,
			}
			router := gin.New()
			router.GET("/api/v1/tasks/:id/spec-files", h.httpListTaskSpecFiles)
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/tasks/task-1/spec-files", nil))

			require.Equal(t, http.StatusOK, rec.Code)
			var body taskSpecFilesResponse
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &body))
			require.Equal(t, tt.wantFolder, body.Folder)
			names := []string{}
			for _, f := range body.Files {
				names = append(names, f.Name)
				require.NotContains(t, f.Content, "secret")
			}
			require.Equal(t, tt.wantFiles, names)
		})
	}
}

func writeSpecTestFile(t *testing.T, path, content string) {
	t.Helper()
	require.NoError(t, os.MkdirAll(filepath.Dir(path), 0o755))
	require.NoError(t, os.WriteFile(path, []byte(content), 0o644))
}
