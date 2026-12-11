package service

import (
	"context"
	"errors"
	"fmt"
	"path"
	"regexp"
	"strings"

	"go.uber.org/zap"

	"github.com/kandev/kandev/internal/events"
	"github.com/kandev/kandev/internal/task/models"
)

// Repo commands are repository scripts as agents see them: an agent lists the
// commands for the folder it works in, saves a repeatable operation it worked
// out (a draft until a person approves it), and reports whether a command
// worked. Agents run the commands with their own shell.

// MaxCommandSavesPerTask caps how many commands one task may create in a
// repository. Updating the task's own draft does not count.
const MaxCommandSavesPerTask = 5

var (
	// ErrCommandValidation marks a caller error the agent can fix.
	ErrCommandValidation = errors.New("invalid command")
	// ErrCommandNotFound hides commands outside the caller's workspace.
	ErrCommandNotFound = errors.New("command not found")
)

// secretPatterns match strings that look like a literal credential. Commands
// must reference secrets through environment variables ($TOKEN) instead.
var secretPatterns = []*regexp.Regexp{
	regexp.MustCompile(`sk-[A-Za-z0-9_-]{8,}`),
	regexp.MustCompile(`\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{8,}`),
	regexp.MustCompile(`github_pat_[A-Za-z0-9_]{8,}`),
	regexp.MustCompile(`xox[abposr]-[A-Za-z0-9-]+`),
	regexp.MustCompile(`(?i)Bearer\s+["']?[^\s$"']`),
	regexp.MustCompile(`\b[0-9a-fA-F]{32,}\b`),
}

// longTokenRun finds long unbroken runs that may be base64 tokens; a run only
// counts when it mixes digits with upper- and lower-case letters.
var longTokenRun = regexp.MustCompile(`[A-Za-z0-9+=_-]{32,}`)

// containsSecret reports whether text holds a token-looking literal.
func containsSecret(text string) bool {
	for _, pattern := range secretPatterns {
		if pattern.MatchString(text) {
			return true
		}
	}
	for _, run := range longTokenRun.FindAllString(text, -1) {
		if strings.ContainsAny(run, "0123456789") &&
			strings.ContainsAny(run, "ABCDEFGHIJKLMNOPQRSTUVWXYZ") &&
			strings.ContainsAny(run, "abcdefghijklmnopqrstuvwxyz") {
			return true
		}
	}
	return false
}

// NormalizeCommandPath turns an agent-supplied folder into a clean
// repo-relative path; "" is the repository root.
func NormalizeCommandPath(raw string) (string, error) {
	p := strings.TrimSpace(strings.ReplaceAll(raw, `\`, "/"))
	for _, segment := range strings.Split(p, "/") {
		if segment == ".." {
			return "", fmt.Errorf("%w: path must stay inside the repository", ErrCommandValidation)
		}
	}
	if p == "" {
		return "", nil
	}
	return strings.TrimPrefix(path.Clean("/"+p), "/"), nil
}

// commandAppliesTo reports whether a command saved for commandPath applies
// to the folder at target: the same folder or one of its parents.
func commandAppliesTo(commandPath, target string) bool {
	return target == "" || commandPath == "" || commandPath == target ||
		strings.HasPrefix(target, commandPath+"/")
}

// commandRepository loads a repository and checks it is in the caller's
// workspace. A repository elsewhere reads as not found.
func (s *Service) commandRepository(ctx context.Context, repositoryID, workspaceID string) (*models.Repository, error) {
	repo, err := s.repoEntities.GetRepository(ctx, repositoryID)
	if err != nil || repo == nil || repo.WorkspaceID != workspaceID {
		return nil, fmt.Errorf("%w: repository %s", ErrCommandNotFound, repositoryID)
	}
	return repo, nil
}

// ListRepositoryCommands returns the published commands for folder and its
// parents (folder "" returns all), plus the calling task's own drafts.
func (s *Service) ListRepositoryCommands(ctx context.Context, repositoryID, folder, workspaceID, callerTaskID string) ([]*models.RepositoryScript, error) {
	if _, err := s.commandRepository(ctx, repositoryID, workspaceID); err != nil {
		return nil, err
	}
	target, err := NormalizeCommandPath(folder)
	if err != nil {
		return nil, err
	}
	scripts, err := s.repoEntities.ListRepositoryScripts(ctx, repositoryID)
	if err != nil {
		return nil, err
	}
	out := make([]*models.RepositoryScript, 0, len(scripts))
	for _, script := range scripts {
		visible := script.Status != models.RepositoryScriptStatusDraft ||
			(callerTaskID != "" && script.CreatedByTaskID == callerTaskID)
		if visible && commandAppliesTo(script.Path, target) {
			out = append(out, script)
		}
	}
	return out, nil
}

// SaveRepositoryCommandRequest is an agent's save of a repo command.
type SaveRepositoryCommandRequest struct {
	RepositoryID string
	WorkspaceID  string
	CallerTaskID string
	Name         string
	Command      string
	Path         string
	When         string
	Check        string
}

// SaveRepositoryCommand creates a draft, or updates the caller's own draft
// with the same name and path. Returns the script and whether it was created.
func (s *Service) SaveRepositoryCommand(ctx context.Context, req SaveRepositoryCommandRequest) (*models.RepositoryScript, bool, error) {
	name := strings.TrimSpace(req.Name)
	command := strings.TrimSpace(req.Command)
	when := strings.TrimSpace(req.When)
	check := strings.TrimSpace(req.Check)
	if req.CallerTaskID == "" {
		return nil, false, fmt.Errorf("%w: a task session is required", ErrCommandValidation)
	}
	if name == "" || command == "" || when == "" {
		return nil, false, fmt.Errorf("%w: name, command and when are required", ErrCommandValidation)
	}
	if containsSecret(command) || containsSecret(check) {
		return nil, false, fmt.Errorf("%w: command looks like it contains a token or key; reference secrets as environment variables ($NAME) instead", ErrCommandValidation)
	}
	folder, err := NormalizeCommandPath(req.Path)
	if err != nil {
		return nil, false, err
	}
	if _, err := s.commandRepository(ctx, req.RepositoryID, req.WorkspaceID); err != nil {
		return nil, false, err
	}
	scripts, err := s.repoEntities.ListRepositoryScripts(ctx, req.RepositoryID)
	if err != nil {
		return nil, false, err
	}
	created := 0
	for _, script := range scripts {
		if script.CreatedByTaskID != req.CallerTaskID {
			continue
		}
		created++
		if script.Status == models.RepositoryScriptStatusDraft && script.Name == name && script.Path == folder {
			script.Command, script.WhenToUse, script.CheckCommand = command, when, check
			if err := s.repoEntities.UpdateRepositoryScript(ctx, script); err != nil {
				return nil, false, err
			}
			s.publishRepositoryScriptEvent(ctx, events.RepositoryScriptUpdated, script)
			return script, false, nil
		}
	}
	if created >= MaxCommandSavesPerTask {
		return nil, false, fmt.Errorf("%w: this task already saved %d commands, the limit", ErrCommandValidation, MaxCommandSavesPerTask)
	}
	script := &models.RepositoryScript{
		RepositoryID:    req.RepositoryID,
		Name:            name,
		Command:         command,
		Position:        len(scripts),
		Path:            folder,
		WhenToUse:       when,
		CheckCommand:    check,
		Status:          models.RepositoryScriptStatusDraft,
		CreatedByTaskID: req.CallerTaskID,
	}
	if err := s.repoEntities.CreateRepositoryScript(ctx, script); err != nil {
		return nil, false, err
	}
	s.publishRepositoryScriptEvent(ctx, events.RepositoryScriptCreated, script)
	return script, true, nil
}

// ReportRepositoryCommand records a run: a failure counts and marks the
// command stale, a success clears stale.
func (s *Service) ReportRepositoryCommand(ctx context.Context, id, workspaceID string, ok bool, note string) (*models.RepositoryScript, error) {
	script, err := s.repoEntities.GetRepositoryScript(ctx, id)
	if err != nil {
		return nil, fmt.Errorf("%w: %s", ErrCommandNotFound, id)
	}
	if _, err := s.commandRepository(ctx, script.RepositoryID, workspaceID); err != nil {
		return nil, fmt.Errorf("%w: %s", ErrCommandNotFound, id)
	}
	if ok {
		script.Stale = false
	} else {
		script.FailCount++
		script.Stale = true
	}
	if err := s.repoEntities.UpdateRepositoryScript(ctx, script); err != nil {
		return nil, err
	}
	s.publishRepositoryScriptEvent(ctx, events.RepositoryScriptUpdated, script)
	s.logger.Info("repository command reported",
		zap.String("script_id", id), zap.Bool("ok", ok), zap.Int("note_len", len(note)))
	return script, nil
}
