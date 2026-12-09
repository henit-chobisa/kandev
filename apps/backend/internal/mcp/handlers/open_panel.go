package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"path/filepath"
	"strings"

	"github.com/kandev/kandev/internal/authz"
	"github.com/kandev/kandev/internal/events"
	"github.com/kandev/kandev/internal/events/bus"
	"github.com/kandev/kandev/internal/task/service"
	ws "github.com/kandev/kandev/pkg/websocket"
)

// Panel kinds the task page can open or focus.
const (
	panelKindFile    = "file"
	panelKindDiff    = "diff"
	panelKindPR      = "pr"
	panelKindBrowser = "browser"
	panelKindPlugin  = "plugin"
)

const (
	maxPanelURLLength   = 2048
	maxPanelPathLength  = 1024
	maxPanelParams      = 16
	maxPanelParamKey    = 64
	maxPanelParamValue  = 1024
	errNoPullRequest    = "no pull request on this task"
	errPanelKindInvalid = "kind must be one of file, diff, pr, browser, plugin"
)

// OpenPanelRequest is the mcp.open_panel payload. Unknown fields are ignored
// because automation authorization adds caller fields to the payload.
type OpenPanelRequest struct {
	TaskID   string            `json:"task_id"`
	Kind     string            `json:"kind"`
	Path     string            `json:"path,omitempty"`
	Line     int               `json:"line,omitempty"`
	Repo     string            `json:"repo,omitempty"`
	URL      string            `json:"url,omitempty"`
	PRNumber int               `json:"pr_number,omitempty"`
	PluginID string            `json:"plugin_id,omitempty"`
	Panel    string            `json:"panel,omitempty"`
	Params   map[string]string `json:"params,omitempty"`
}

// PanelOpenEvent is the event and WS payload. PRKey is "owner/repo/number".
type PanelOpenEvent struct {
	TaskID   string            `json:"task_id"`
	Kind     string            `json:"kind"`
	Path     string            `json:"path,omitempty"`
	Line     int               `json:"line,omitempty"`
	Repo     string            `json:"repo,omitempty"`
	URL      string            `json:"url,omitempty"`
	PRKey    string            `json:"pr_key,omitempty"`
	PluginID string            `json:"plugin_id,omitempty"`
	Panel    string            `json:"panel,omitempty"`
	Params   map[string]string `json:"params,omitempty"`
}

// handleOpenPanel sends a one-off open request to the task's open pages.
// Nothing is stored.
func (h *Handlers) handleOpenPanel(ctx context.Context, msg *ws.Message) (*ws.Message, error) {
	var req OpenPanelRequest
	if err := json.Unmarshal(msg.Payload, &req); err != nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeBadRequest, "Invalid payload: "+err.Error(), nil)
	}
	if req.TaskID == "" {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation, "task_id is required", nil)
	}
	if err := validateOpenPanel(req); err != nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation, err.Error(), nil)
	}
	if h.taskSvc == nil || h.eventBus == nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeInternalError, "task service is not available", nil)
	}
	if err := h.taskSvc.AuthorizeTaskScope(ctx, req.TaskID, authz.ScopeTaskWrite); err != nil {
		if errors.Is(err, service.ErrForbidden) {
			return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeForbidden, "task access denied", nil)
		}
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeNotFound, "task not found", nil)
	}
	if task, err := h.taskSvc.GetTask(ctx, req.TaskID); err != nil || task == nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeNotFound, "task not found", nil)
	}
	event := PanelOpenEvent{
		TaskID: req.TaskID, Kind: req.Kind, Path: req.Path, Line: req.Line, Repo: req.Repo,
		URL: req.URL, PluginID: req.PluginID, Panel: req.Panel, Params: req.Params,
	}
	if req.Kind == panelKindPR {
		pr, err := pickPR(h.taskPRs(ctx, req.TaskID), req.PRNumber, req.Repo)
		if err != nil {
			return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeValidation, err.Error(), nil)
		}
		event.PRKey = fmt.Sprintf("%s/%s/%d", pr.Owner, pr.Repo, pr.Number)
		event.Repo = ""
	}
	if err := h.eventBus.Publish(ctx, events.TaskPanelOpenRequested,
		bus.NewEvent(events.TaskPanelOpenRequested, "mcp-handlers", event)); err != nil {
		return ws.NewError(msg.ID, msg.Action, ws.ErrorCodeInternalError, "Failed to send panel open request", nil)
	}
	return ws.NewResponse(msg.ID, msg.Action, map[string]interface{}{"sent": true})
}

// taskPRs lists the task's GitHub PRs. No lister or a lookup failure is
// treated as no PR.
func (h *Handlers) taskPRs(ctx context.Context, taskID string) []TaskPRInfo {
	if h.taskPRLister == nil {
		return nil
	}
	byTask, err := h.taskPRLister.ListTaskPRsByTaskIDs(ctx, []string{taskID})
	if err != nil {
		return nil
	}
	return byTask[taskID]
}

// validateOpenPanel checks the fields each kind needs and the size caps.
func validateOpenPanel(req OpenPanelRequest) error {
	if req.Line < 0 {
		return errors.New("line must be 1 or more")
	}
	switch req.Kind {
	case panelKindFile, panelKindDiff:
		return validatePanelPath(req.Path)
	case panelKindPR:
		if req.PRNumber < 0 {
			return errors.New("pr_number must be 1 or more")
		}
		return nil
	case panelKindBrowser:
		return validatePanelURL(req.URL)
	case panelKindPlugin:
		return validatePanelPlugin(req)
	default:
		return errors.New(errPanelKindInvalid)
	}
}

func validatePanelPath(path string) error {
	if path == "" {
		return errors.New("path is required")
	}
	if len(path) > maxPanelPathLength {
		return fmt.Errorf("path must be at most %d characters", maxPanelPathLength)
	}
	if strings.HasPrefix(path, "~") || !filepath.IsLocal(path) {
		return errors.New("path must be relative to the repository, without .. or ~")
	}
	return nil
}

func validatePanelURL(raw string) error {
	if raw == "" {
		return errors.New("url is required")
	}
	if len(raw) > maxPanelURLLength {
		return fmt.Errorf("url must be at most %d characters", maxPanelURLLength)
	}
	parsed, err := url.Parse(raw)
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return errors.New("url must be an http or https URL")
	}
	return nil
}

func validatePanelPlugin(req OpenPanelRequest) error {
	if req.PluginID == "" {
		return errors.New("plugin_id is required")
	}
	if req.Panel == "" {
		return errors.New("panel is required")
	}
	if len(req.Params) > maxPanelParams {
		return fmt.Errorf("params must have at most %d entries", maxPanelParams)
	}
	for key, value := range req.Params {
		if len(key) > maxPanelParamKey || len(value) > maxPanelParamValue {
			return fmt.Errorf("params keys must be at most %d characters and values at most %d", maxPanelParamKey, maxPanelParamValue)
		}
	}
	return nil
}

// pickPR selects the PR to open: the first PR in lister order, or the first
// with the given number (and repository, when repo is set).
func pickPR(prs []TaskPRInfo, number int, repo string) (TaskPRInfo, error) {
	if len(prs) == 0 {
		return TaskPRInfo{}, errors.New(errNoPullRequest)
	}
	if number == 0 {
		return prs[0], nil
	}
	for _, pr := range prs {
		if pr.Number == number && (repo == "" || pr.Repo == repo) {
			return pr, nil
		}
	}
	return TaskPRInfo{}, fmt.Errorf("pull request #%d is not on this task", number)
}
