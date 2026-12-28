package orchestrator

import (
	"github.com/kandev/kandev/internal/sysprompt"
	"github.com/kandev/kandev/internal/task/models"
)

// ThinkingBoard says what an agent must know about the board while a person
// has it open on a task. It returns "" when the board is closed.
type ThinkingBoard interface {
	PromptNote(taskID, sessionID string) string
}

// SetThinkingBoard wires the thinking board into the prompt path.
func (s *Service) SetThinkingBoard(board ThinkingBoard) { s.thinkingBoard = board }

func (s *Service) withThinkingBoard(session *models.TaskSession, prompt string) string {
	if s.thinkingBoard == nil || session == nil {
		return prompt
	}
	note := s.thinkingBoard.PromptNote(session.TaskID, session.ID)
	if note == "" {
		return prompt
	}
	return sysprompt.Wrap(note) + "\n\n" + prompt
}
