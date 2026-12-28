package voicecall

import (
	"encoding/json"
	"regexp"
	"strings"
)

type rowKind int

const (
	rowIgnored rowKind = iota
	rowTurnStarted
	rowTurnEnded
	rowStdout
	rowLine
)

type rowEvent struct {
	kind rowKind
	who  string
	text string
}

type transcriptRow struct {
	Type    string          `json:"type"`
	Subtype string          `json:"subtype"`
	IsMeta  bool            `json:"isMeta"`
	Content json.RawMessage `json:"content"`
	Message struct {
		Content json.RawMessage `json:"content"`
	} `json:"message"`
}

type contentBlock struct {
	Type  string                 `json:"type"`
	Text  string                 `json:"text"`
	Name  string                 `json:"name"`
	Input map[string]interface{} `json:"input"`
}

const interruptedMarker = "[Request interrupted"

var stdoutTags = regexp.MustCompile(`</?local-command-(stdout|stderr)>`)

// parseTranscriptRow turns one transcript line into what it means for a call.
func parseTranscriptRow(line []byte) []rowEvent {
	var row transcriptRow
	if json.Unmarshal(line, &row) != nil {
		return nil
	}
	switch row.Type {
	case "system":
		return parseSystemRow(row)
	case "assistant":
		return parseAssistantRow(row)
	case "user":
		return parseUserRow(row)
	}
	return nil
}

func parseSystemRow(row transcriptRow) []rowEvent {
	var content string
	_ = json.Unmarshal(row.Content, &content)
	switch row.Subtype {
	case "local_command", "informational":
		text := strings.TrimSpace(stdoutTags.ReplaceAllString(content, ""))
		return []rowEvent{{kind: rowStdout, text: text}}
	case "voice_call_talk":
		return parseTalk(content)
	case "turn_duration":
		return []rowEvent{{kind: rowTurnEnded}}
	}
	return nil
}

// parseTalk splits a talk row into one line per speaker.
func parseTalk(content string) []rowEvent {
	var events []rowEvent
	for _, line := range strings.Split(content, "\n") {
		if text, ok := strings.CutPrefix(line, "User (voice): "); ok {
			events = append(events, rowEvent{kind: rowLine, who: whoYou, text: text})
		} else if text, ok := strings.CutPrefix(line, "Claude (voice): "); ok {
			events = append(events, rowEvent{kind: rowLine, who: whoClaude, text: text})
		} else if len(events) > 0 {
			events[len(events)-1].text += "\n" + line
		}
	}
	return events
}

func parseAssistantRow(row transcriptRow) []rowEvent {
	var blocks []contentBlock
	if json.Unmarshal(row.Message.Content, &blocks) != nil {
		return nil
	}
	var events []rowEvent
	for _, block := range blocks {
		switch {
		case block.Type == "text" && strings.TrimSpace(block.Text) != "":
			events = append(events, rowEvent{kind: rowLine, who: whoAgent, text: strings.TrimSpace(block.Text)})
		case block.Type == "tool_use":
			events = append(events, rowEvent{kind: rowLine, who: whoTool, text: toolText(block.Name, block.Input)})
		}
	}
	return events
}

// toolText names what a tool call acts on, falling back to the tool's name.
func toolText(name string, input map[string]interface{}) string {
	text := name
	for _, key := range []string{"command", "file_path", "path", "pattern", "url", "query", "description"} {
		if value, ok := input[key].(string); ok && value != "" {
			text = value
			break
		}
	}
	runes := []rune(text)
	if len(runes) > maxToolTextRunes {
		return string(runes[:maxToolTextRunes]) + "…"
	}
	return text
}

func parseUserRow(row transcriptRow) []rowEvent {
	if row.IsMeta {
		return nil
	}
	var text string
	if json.Unmarshal(row.Message.Content, &text) != nil {
		var blocks []contentBlock
		if json.Unmarshal(row.Message.Content, &blocks) != nil {
			return nil
		}
		for _, block := range blocks {
			if block.Type == "tool_result" {
				return nil
			}
			text += block.Text
		}
	}
	switch {
	case strings.HasPrefix(text, interruptedMarker):
		return []rowEvent{{kind: rowTurnEnded}}
	case strings.HasPrefix(text, "<command-"), strings.HasPrefix(text, "<local-command"):
		return nil
	}
	return []rowEvent{{kind: rowTurnStarted}}
}

// parseDebugLine reports the call connecting or its channel closing.
func parseDebugLine(line string) (welcomed bool, ended bool, leftByUs bool) {
	if !strings.Contains(line, "[voice_call]") {
		return false, false, false
	}
	switch {
	case strings.Contains(line, "agent-peer: welcomed"):
		return true, false, false
	case strings.Contains(line, "channel ended"):
		return false, true, strings.Contains(line, "reason=left")
	}
	return false, false, false
}
