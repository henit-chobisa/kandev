package service

import (
	"context"
	"errors"
	"fmt"
	"path"
	"regexp"
	"slices"
	"strings"

	"go.uber.org/zap"

	"github.com/kandev/kandev/internal/events"
	"github.com/kandev/kandev/internal/task/models"
)

// Repo commands are repository scripts as agents see them: an agent lists the
// commands for the folder it works in, saves a repeatable operation it worked
// out, and reports whether a command
// worked. A save is published at once; agents run the commands with their
// own shell.

// MaxCommandSavesPerTask caps how many commands one task may create in a
// repository. Updating an existing command does not count.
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

// resolveCommandRepositoryID returns repositoryID, or when it is empty the
// calling task's repository if the task has exactly one.
func (s *Service) resolveCommandRepositoryID(ctx context.Context, repositoryID, callerTaskID string) (string, error) {
	if repositoryID != "" {
		return repositoryID, nil
	}
	links, err := s.taskRepos.ListTaskRepositories(ctx, callerTaskID)
	if err != nil {
		return "", err
	}
	ids := make([]string, 0, len(links))
	for _, link := range links {
		if !slices.Contains(ids, link.RepositoryID) {
			ids = append(ids, link.RepositoryID)
		}
	}
	if len(ids) == 1 {
		return ids[0], nil
	}
	if len(ids) == 0 {
		return "", fmt.Errorf("%w: repository_id is required: your task has no repository", ErrCommandValidation)
	}
	named := make([]string, 0, len(ids))
	for _, id := range ids {
		name := ""
		if repo, err := s.repoEntities.GetRepository(ctx, id); err == nil && repo != nil {
			name = repo.Name
		}
		named = append(named, fmt.Sprintf("%s (%s)", id, name))
	}
	return "", fmt.Errorf("%w: repository_id is required: your task has %d repositories: %s",
		ErrCommandValidation, len(ids), strings.Join(named, ", "))
}

// ListRepositoryCommands returns the published commands for folder and its
// parents (folder "" returns all).
func (s *Service) ListRepositoryCommands(ctx context.Context, repositoryID, folder, workspaceID, callerTaskID string) ([]*models.RepositoryScript, error) {
	repositoryID, err := s.resolveCommandRepositoryID(ctx, repositoryID, callerTaskID)
	if err != nil {
		return nil, err
	}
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
		if script.Status != models.RepositoryScriptStatusDraft && commandAppliesTo(script.Path, target) {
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

// SaveRepositoryCommand publishes a command, or updates the command with the
// same name and path whoever saved it (last writer wins). Returns the script
// and whether it was created.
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
	if req.RepositoryID, err = s.resolveCommandRepositoryID(ctx, req.RepositoryID, req.CallerTaskID); err != nil {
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
		if script.Name == name && script.Path == folder {
			script.Command, script.WhenToUse, script.CheckCommand = command, when, check
			script.Status = models.RepositoryScriptStatusPublished
			if err := s.repoEntities.UpdateRepositoryScript(ctx, script); err != nil {
				return nil, false, err
			}
			s.publishRepositoryScriptEvent(ctx, events.RepositoryScriptUpdated, script)
			return script, false, nil
		}
		if script.CreatedByTaskID == req.CallerTaskID {
			created++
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
		Status:          models.RepositoryScriptStatusPublished,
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
	if err := s.repoEntities.RecordRepositoryScriptRun(ctx, id, ok); err != nil {
		return nil, err
	}
	if script, err = s.repoEntities.GetRepositoryScript(ctx, id); err != nil {
		return nil, err
	}
	s.publishRepositoryScriptEvent(ctx, events.RepositoryScriptUpdated, script)
	s.logger.Info("repository command reported",
		zap.String("script_id", id), zap.Bool("ok", ok), zap.Int("note_len", len(note)))
	return script, nil
}
