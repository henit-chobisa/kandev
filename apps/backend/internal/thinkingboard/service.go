package thinkingboard

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sync"
	"time"

	"github.com/kandev/kandev/internal/events"
	"github.com/kandev/kandev/internal/events/bus"
)

// openFor is how long a page keeps the board open without saying so again. A
// closed laptop or tab then never leaves the agent drawing for nobody.
const openFor = 150 * time.Second

const reminder = "The thinking board is still open and fills the person's screen. Answer on it: draw_board_kandev for what is new, then walk_board_kandev, then reply with the same sentences. A case or a \"what if\" goes on the board they already know, not on a new one. A board they see for the first time is introduced first: what the picture is, each box, how they connect. Tasks, pull requests, tables, lists, code and pictures are cards too. If you no longer have its rules, call read_board_kandev first."

//go:embed text/rules.md
var rules string

// Opened is what a person says on a call by opening the board.
const Opened = "I opened the thinking board."

// lookFor is the silence on a call in which the person looks at a new board
// before the agent, which speaks as soon as it has its answer, starts talking.
const lookFor = time.Second

const callNote = "In Kandev the person can open a thinking board, a full-screen drawing you share. When they open it, Kandev tells you and sends its rules. Until then, do not mention or use it."

// ErrNotOpen refuses a drawing nobody would see: only the person opens the board.
var ErrNotOpen = errors.New("the person has not opened the thinking board, and only they can. Answer in chat")

var safeTaskID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

// Publisher sends board changes to the task page.
type Publisher interface {
	Publish(ctx context.Context, subject string, event *bus.Event) error
}

// Update is what a task page receives. Boards is set for a drawing, Steps for a walk.
type Update struct {
	TaskID string `json:"task_id"`
	Boards Boards `json:"boards,omitempty"`
	Wiped  bool   `json:"wiped,omitempty"`
	Steps  []Step `json:"steps,omitempty"`
}

// opening is one stretch of time a person has the board open on a task.
type opening struct {
	until time.Time
	used  map[string]bool // sessions whose agent has worked on the board, so it has the rules
	front string          // the board the last walk ended on, empty before the first walk
}

// Service keeps the boards on disk, one file for each task.
type Service struct {
	dir    string
	bus    Publisher
	now    func() time.Time
	mu     sync.Mutex
	open   map[string]*opening
	onCall func(sessionID string) bool
	look   time.Duration
}

// NewService stores boards under dataDir.
func NewService(dataDir string, publisher Publisher) *Service {
	return &Service{
		dir: filepath.Join(dataDir, "thinking-boards"), bus: publisher, now: time.Now,
		open: map[string]*opening{}, onCall: func(string) bool { return false }, look: lookFor,
	}
}

// SetOnCall tells the board which sessions are speaking on a voice call.
func (s *Service) SetOnCall(onCall func(sessionID string) bool) { s.onCall = onCall }

// SetOpen records that a page shows the board, or closed it. It reports whether
// the board just went from closed to open.
func (s *Service) SetOpen(taskID string, open bool) (opened bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if !open {
		delete(s.open, taskID)
		return false
	}
	current := s.current(taskID)
	if current == nil {
		current = &opening{used: map[string]bool{}}
		s.open[taskID] = current
		opened = true
	}
	current.until = s.now().Add(openFor)
	return opened
}

// IsOpen reports whether a person has the board of a task on their screen.
func (s *Service) IsOpen(taskID string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.current(taskID) != nil
}

func (s *Service) current(taskID string) *opening {
	current := s.open[taskID]
	if current == nil || s.now().After(current.until) {
		return nil
	}
	return current
}

// PromptNote is what an agent must know before a message sent while the board is
// open: the rules until it has worked on the board, then a short reminder.
func (s *Service) PromptNote(taskID, sessionID string) string {
	s.mu.Lock()
	defer s.mu.Unlock()
	current := s.current(taskID)
	switch {
	case current == nil:
		return ""
	case current.used[sessionID]:
		return reminder
	default:
		return rules
	}
}

// CallPrompt is what an agent must know about the board before a voice call.
func (s *Service) CallPrompt(taskID string) string {
	if s.IsOpen(taskID) {
		return rules
	}
	return callNote
}

func (s *Service) markUsed(taskID, sessionID string) {
	if current := s.current(taskID); current != nil && sessionID != "" {
		current.used[sessionID] = true
	}
}

// Get returns the boards of a task. A task without any gets one empty board.
func (s *Service) Get(taskID string) (Boards, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.load(taskID)
}

// Read is Get for an agent: with the rules, and without long code.
func (s *Service) Read(taskID, sessionID string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	boards, err := s.load(taskID)
	if err != nil {
		return "", err
	}
	short := Boards{}
	for id, board := range boards {
		if board.Code != nil {
			code := *board.Code
			code.Lines = []string{fmt.Sprintf("%d lines", len(board.Code.Lines))}
			board.Code = &code
		}
		short[id] = board
	}
	data, err := json.Marshal(short)
	if err != nil {
		return "", err
	}
	if s.current(taskID) == nil {
		return "The board is closed. Answer in chat until the person opens it. What is on it: " + string(data), nil
	}
	s.markUsed(taskID, sessionID)
	return rules + "\nOn the board now: " + string(data), nil
}

// Draw changes one board, saves it and shows it.
func (s *Service) Draw(ctx context.Context, taskID, sessionID string, d Drawing) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	current := s.current(taskID)
	if current == nil {
		return "", ErrNotOpen
	}
	boards, err := s.load(taskID)
	if err != nil {
		return "", err
	}
	if d.Board == "" || d.ClearAll {
		d.Board = rootID
	}
	if err := boards.checkClearing(d, current.front); err != nil {
		return "", err
	}
	next, err := boards.draw(d)
	if err != nil {
		return "", err
	}
	if err := s.save(taskID, next); err != nil {
		return "", err
	}
	if d.ClearAll {
		current.front = rootID
	}
	s.markUsed(taskID, sessionID)
	if err := s.publish(ctx, Update{TaskID: taskID, Boards: next, Wiped: d.ClearAll}); err != nil {
		return "", err
	}
	return next.notes(d.Board), nil
}

// Walk moves the person through the board, one sentence for each step.
func (s *Service) Walk(ctx context.Context, taskID, sessionID string, steps []Step) (string, error) {
	isNew, err := s.startWalk(ctx, taskID, sessionID, steps)
	if err != nil {
		return "", err
	}
	if s.onCall(sessionID) {
		if isNew {
			select {
			case <-time.After(s.look):
			case <-ctx.Done():
			}
		}
		return "The board is ready. Now reply with the same sentences, in the same order, and nothing else.", nil
	}
	return "The board is showing it, with your sentences as captions. Now reply with the same sentences, and nothing else.", nil
}

// startWalk shows the walk. It reports whether the walk opens on a board the
// person has not seen before.
func (s *Service) startWalk(ctx context.Context, taskID, sessionID string, steps []Step) (isNew bool, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	current := s.current(taskID)
	if current == nil {
		return false, ErrNotOpen
	}
	boards, err := s.load(taskID)
	if err != nil {
		return false, err
	}
	if err := boards.checkWalk(steps); err != nil {
		return false, err
	}
	if err := boards.checkIntroductions(steps); err != nil {
		return false, err
	}
	isNew = !boards[steps[0].Board].Met
	for _, step := range steps {
		board := boards[step.Board]
		board.Met = true
		boards[step.Board] = board
	}
	if err := s.save(taskID, boards); err != nil {
		return false, err
	}
	current.front = steps[len(steps)-1].Board
	s.markUsed(taskID, sessionID)
	return isNew, s.publish(ctx, Update{TaskID: taskID, Steps: steps})
}

func (s *Service) publish(ctx context.Context, update Update) error {
	return s.bus.Publish(ctx, events.TaskThinkingBoardChanged,
		bus.NewEvent(events.TaskThinkingBoardChanged, "thinking-board", update))
}

func (s *Service) path(taskID string) (string, error) {
	if !safeTaskID.MatchString(taskID) {
		return "", errors.New("invalid task id")
	}
	return filepath.Join(s.dir, taskID+".json"), nil
}

func (s *Service) load(taskID string) (Boards, error) {
	path, err := s.path(taskID)
	if err != nil {
		return nil, err
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return newBoards(), nil
	}
	if err != nil {
		return nil, err
	}
	var boards Boards
	if err := json.Unmarshal(data, &boards); err != nil {
		return nil, fmt.Errorf("the saved board is damaged: %w", err)
	}
	if _, ok := boards[rootID]; !ok {
		return newBoards(), nil
	}
	return boards, nil
}

func (s *Service) save(taskID string, boards Boards) error {
	path, err := s.path(taskID)
	if err != nil {
		return err
	}
	data, err := json.Marshal(boards)
	if err != nil {
		return err
	}
	if err := os.MkdirAll(s.dir, 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(path+".tmp", data, 0o600); err != nil {
		return err
	}
	return os.Rename(path+".tmp", path)
}
