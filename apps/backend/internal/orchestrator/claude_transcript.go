package orchestrator

import (
	"bufio"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// claudeTranscriptHoldsPrompt reports whether Claude's own transcript of a
// conversation holds a user message with text, written at or after since.
// Claude keeps one transcript per conversation, at
// <projectsDir>/<project directory>/<conversation id>.jsonl.
func claudeTranscriptHoldsPrompt(projectsDir, conversationID, text string, since time.Time) bool {
	text = strings.TrimSpace(text)
	if text == "" || conversationID != filepath.Base(conversationID) {
		return false
	}
	projects, err := os.ReadDir(projectsDir)
	if err != nil {
		return false
	}
	for _, project := range projects {
		transcript, err := os.Open(filepath.Join(projectsDir, project.Name(), conversationID+".jsonl"))
		if err != nil {
			continue
		}
		found := transcriptHasUserMessage(transcript, text, since)
		_ = transcript.Close()
		return found
	}
	return false
}

type transcriptLine struct {
	Type      string    `json:"type"`
	Timestamp time.Time `json:"timestamp"`
	Message   struct {
		Content json.RawMessage `json:"content"`
	} `json:"message"`
}

func transcriptHasUserMessage(transcript io.Reader, text string, since time.Time) bool {
	lines := bufio.NewReader(transcript)
	for {
		raw, err := lines.ReadBytes('\n')
		var line transcriptLine
		if json.Unmarshal(raw, &line) == nil &&
			line.Type == "user" && !line.Timestamp.Before(since) && strings.Contains(messageText(line.Message.Content), text) {
			return true
		}
		if err != nil {
			return false
		}
	}
}

// messageText reads message content that is either a string or a list of
// blocks, and returns the text of the blocks that carry any.
func messageText(content json.RawMessage) string {
	var plain string
	if json.Unmarshal(content, &plain) == nil {
		return plain
	}
	var blocks []struct {
		Text string `json:"text"`
	}
	_ = json.Unmarshal(content, &blocks)
	texts := make([]string, 0, len(blocks))
	for _, block := range blocks {
		texts = append(texts, block.Text)
	}
	return strings.Join(texts, "\n")
}
