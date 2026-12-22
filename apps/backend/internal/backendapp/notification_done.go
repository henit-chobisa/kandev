package backendapp

import (
	"context"
	"fmt"
	"strconv"
	"sync"
	"time"

	"go.uber.org/zap"

	"github.com/kandev/kandev/internal/common/logger"
	"github.com/kandev/kandev/internal/events"
	"github.com/kandev/kandev/internal/events/bus"
	"github.com/kandev/kandev/internal/github"
	taskmodels "github.com/kandev/kandev/internal/task/models"
	wfmodels "github.com/kandev/kandev/internal/workflow/models"
)

// doneTransitionFreshness bounds how old a step transition may be when its
// task.updated arrives. An unrelated edit of a card that finished long ago
// (or the first update after a restart) must not push "done" again.
const doneTransitionFreshness = 15 * time.Minute

type doneTaskReader interface {
	GetTask(ctx context.Context, id string) (*taskmodels.Task, error)
	ListChildren(ctx context.Context, parentID string) ([]*taskmodels.Task, error)
	ListTaskStepTransitions(ctx context.Context, taskID string, beforeID int64, limit int) ([]taskmodels.StepTransition, error)
}

type doneStepReader interface {
	ListStepsByWorkflow(ctx context.Context, workflowID string) ([]*wfmodels.WorkflowStep, error)
}

type donePRReader interface {
	ListTaskPRsByTaskIDs(ctx context.Context, taskIDs []string) (map[string][]*github.TaskPR, error)
}

type doneNotificationSink interface {
	HandleTaskDone(ctx context.Context, taskID, occurrenceID, step string, lead bool, prs []string)
}

// taskDoneNotifier raises task.done when a card enters a finished step (the
// workflow's final step, "Waiting for Merge" or "Retired"), and for a lead
// when its last child does. It fires on the transition, never on later
// updates of a card that is already finished.
type taskDoneNotifier struct {
	tasks doneTaskReader
	steps doneStepReader
	prs   donePRReader
	sink  doneNotificationSink
	now   func() time.Time

	mu   sync.Mutex
	seen map[string]int64
}

func subscribeTaskDoneNotifications(
	eventBus bus.EventBus,
	sink doneNotificationSink,
	tasks doneTaskReader,
	steps doneStepReader,
	prs donePRReader,
	log *logger.Logger,
) {
	if eventBus == nil || sink == nil || tasks == nil || steps == nil {
		return
	}
	notifier := &taskDoneNotifier{tasks: tasks, steps: steps, prs: prs, sink: sink, now: time.Now}
	for _, subject := range []string{events.TaskUpdated, events.TaskMoved} {
		_, err := eventBus.Subscribe(subject, func(ctx context.Context, event *bus.Event) error {
			var payload struct {
				TaskID           string `json:"task_id"`
				StepTransitionID any    `json:"step_transition_id"`
			}
			if decodeEventData(event.Data, &payload) && payload.TaskID != "" {
				notifier.handle(ctx, payload.TaskID, transitionIDOf(payload.StepTransitionID))
			}
			return nil
		})
		if err != nil {
			log.Error("Failed to subscribe to task done notifications", zap.String("subject", subject), zap.Error(err))
		}
	}
}

// transitionIDOf reads step_transition_id, a number in-process and a JSON
// number or string once it crosses NATS. Zero means unknown.
func transitionIDOf(raw any) int64 {
	switch v := raw.(type) {
	case float64:
		return int64(v)
	case string:
		id, _ := strconv.ParseInt(v, 10, 64)
		return id
	}
	return 0
}

// alreadySeen reports whether transitionID was handled for taskID, and
// records it. A zero id is never treated as seen.
func (n *taskDoneNotifier) alreadySeen(taskID string, transitionID int64) bool {
	if transitionID == 0 {
		return false
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.seen == nil {
		n.seen = make(map[string]int64)
	}
	if n.seen[taskID] == transitionID {
		return true
	}
	n.seen[taskID] = transitionID
	return false
}

func (n *taskDoneNotifier) handle(ctx context.Context, taskID string, transitionID int64) {
	if n.alreadySeen(taskID, transitionID) {
		return
	}
	task, err := n.tasks.GetTask(ctx, taskID)
	if err != nil || task == nil || task.IsEphemeral || task.WorkflowStepID == "" {
		return
	}
	transitions, err := n.tasks.ListTaskStepTransitions(ctx, taskID, 0, 1)
	if err != nil || len(transitions) == 0 {
		return
	}
	latest := transitions[0]
	if latest.ToWorkflowStepID == nil || *latest.ToWorkflowStepID != task.WorkflowStepID ||
		n.now().Sub(latest.OccurredAt) > doneTransitionFreshness {
		return
	}
	steps := newDoneStepCache(n.steps)
	step, finished := steps.finished(ctx, task.WorkflowID, task.WorkflowStepID)
	if !finished {
		return
	}
	if latest.FromWorkflowStepID != nil && latest.FromWorkflowID != nil {
		if _, wasFinished := steps.finished(ctx, *latest.FromWorkflowID, *latest.FromWorkflowStepID); wasFinished {
			return
		}
	}
	occurrence := fmt.Sprintf("%s:done:%d", task.ID, latest.ID)
	children, _ := n.tasks.ListChildren(ctx, task.ID)
	n.sink.HandleTaskDone(ctx, task.ID, occurrence, step.Name, len(children) > 0, n.prLines(ctx, task.ID, children))
	if task.ParentID != "" {
		n.handleParent(ctx, task.ParentID, steps)
	}
}

// handleParent notifies a lead once its last child reaches a finished step.
// The occurrence is the lead plus the latest transition among all its
// children, the one that completed the set, so a later check triggered by
// another child produces the same key and the lead is told once.
func (n *taskDoneNotifier) handleParent(ctx context.Context, parentID string, steps *doneStepCache) {
	parent, err := n.tasks.GetTask(ctx, parentID)
	if err != nil || parent == nil || parent.ArchivedAt != nil {
		return
	}
	if _, finished := steps.finished(ctx, parent.WorkflowID, parent.WorkflowStepID); finished {
		return
	}
	children, err := n.tasks.ListChildren(ctx, parentID)
	if err != nil || len(children) == 0 {
		return
	}
	for _, child := range children {
		if _, finished := steps.finished(ctx, child.WorkflowID, child.WorkflowStepID); !finished {
			return
		}
	}
	completedBy := n.latestChildTransition(ctx, children)
	if completedBy == 0 || n.alreadySeen(parentID+":children-done", completedBy) {
		return
	}
	occurrence := fmt.Sprintf("%s:children-done:%d", parentID, completedBy)
	n.sink.HandleTaskDone(ctx, parentID, occurrence, "", true, n.prLines(ctx, parentID, children))
}

// latestChildTransition returns the highest step transition id among
// children, or 0 when none can be read.
func (n *taskDoneNotifier) latestChildTransition(ctx context.Context, children []*taskmodels.Task) int64 {
	var latest int64
	for _, child := range children {
		transitions, err := n.tasks.ListTaskStepTransitions(ctx, child.ID, 0, 1)
		if err != nil {
			return 0
		}
		if len(transitions) > 0 && transitions[0].ID > latest {
			latest = transitions[0].ID
		}
	}
	return latest
}

// prLines lists the pull requests of a task and its children as "#12 Title".
func (n *taskDoneNotifier) prLines(ctx context.Context, taskID string, children []*taskmodels.Task) []string {
	if n.prs == nil {
		return nil
	}
	ids := []string{taskID}
	for _, child := range children {
		ids = append(ids, child.ID)
	}
	byTask, err := n.prs.ListTaskPRsByTaskIDs(ctx, ids)
	if err != nil {
		return nil
	}
	var lines []string
	for _, id := range ids {
		for _, pr := range byTask[id] {
			if pr == nil || pr.PRNumber == 0 {
				continue
			}
			lines = append(lines, fmt.Sprintf("#%d %s", pr.PRNumber, pr.PRTitle))
		}
	}
	return lines
}

// doneStepCache reads each workflow's steps once per event.
type doneStepCache struct {
	reader doneStepReader
	byID   map[string][]*wfmodels.WorkflowStep
}

func newDoneStepCache(reader doneStepReader) *doneStepCache {
	return &doneStepCache{reader: reader, byID: map[string][]*wfmodels.WorkflowStep{}}
}

func (c *doneStepCache) finished(ctx context.Context, workflowID, stepID string) (*wfmodels.WorkflowStep, bool) {
	if workflowID == "" || stepID == "" {
		return nil, false
	}
	steps, ok := c.byID[workflowID]
	if !ok {
		var err error
		steps, err = c.reader.ListStepsByWorkflow(ctx, workflowID)
		if err != nil {
			return nil, false
		}
		c.byID[workflowID] = steps
	}
	for _, step := range steps {
		if step != nil && step.ID == stepID {
			return step, wfmodels.IsFinishedStep(step, wfmodels.NextStepByPosition(steps, step))
		}
	}
	return nil, false
}
