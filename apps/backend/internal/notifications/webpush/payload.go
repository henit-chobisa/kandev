package webpush

import (
	"encoding/json"
	"net/url"
	"unicode/utf8"
)

// maxPayloadBytes keeps the encrypted body comfortably below the 4096-byte
// limit push services enforce.
const maxPayloadBytes = 2048

const (
	maxTitleRunes = 80
	maxBodyRunes  = 160
)

func encodePayload(p Payload) ([]byte, error) {
	p.Title = truncateRunes(p.Title, maxTitleRunes)
	p.Body = truncateRunes(p.Body, maxBodyRunes)
	body, err := json.Marshal(p)
	if err != nil {
		return nil, err
	}
	if len(body) > maxPayloadBytes {
		p.Body = ""
		return json.Marshal(p)
	}
	return body, nil
}

func truncateRunes(s string, limit int) string {
	if utf8.RuneCountInString(s) <= limit {
		return s
	}
	runes := []rune(s)
	return string(runes[:limit-1]) + "…"
}

// TaskURL is the in-app deep link for a task, optionally focused on a session.
// It is origin-relative so the service worker resolves it against whatever
// origin the user reaches Kandev through.
func TaskURL(taskID, sessionID string) string {
	if taskID == "" {
		return "/"
	}
	link := "/t/" + url.PathEscape(taskID)
	if sessionID != "" {
		link += "?sessionId=" + url.QueryEscape(sessionID)
	}
	return link
}

// Event types whose push lands on an answer sheet; see AttentionURL.
const (
	eventSessionStalled = "session.stalled"
	eventTaskDone       = "task.done"
)

// attentionFor maps an event to the landing intent the task page opens on and
// the query key that names the ask. A permission or a question without its
// pending id has nothing to answer, so it opens the plain task.
func attentionFor(eventType, occurrenceID string) (intent, idKey string) {
	switch eventType {
	case eventPermissionRequested:
		if occurrenceID != "" {
			return "permission", "pending"
		}
	case eventClarificationAsked:
		if occurrenceID != "" {
			return "question", "q"
		}
	case eventSessionStalled:
		return "stalled", ""
	case eventSessionFailed:
		return "failed", ""
	case eventTaskDone:
		return "done", ""
	}
	return "", ""
}

// AttentionURL is the deep link a push opens: the task, plus an intent the
// task page turns into an answer sheet (`?attention=permission&pending=<id>`,
// `?attention=question&q=<id>`, `?attention=stalled`, `?attention=failed`,
// `?attention=done`). iOS shows no action buttons on a web push, so the tap
// itself has to land on the answer. Other events get the plain TaskURL.
func AttentionURL(eventType, taskID, sessionID, occurrenceID string) string {
	intent, idKey := attentionFor(eventType, occurrenceID)
	if taskID == "" || intent == "" {
		return TaskURL(taskID, sessionID)
	}
	query := url.Values{"attention": {intent}}
	if idKey != "" {
		query.Set(idKey, occurrenceID)
	}
	if sessionID != "" {
		query.Set("sessionId", sessionID)
	}
	return "/t/" + url.PathEscape(taskID) + "?" + query.Encode()
}
