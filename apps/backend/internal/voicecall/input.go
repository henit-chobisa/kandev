package voicecall

import (
	"strings"
	"unicode"
)

// cleanInput makes typed text safe for a terminal: it can neither press a key
// nor run a command, shell line or memory note.
func cleanInput(text string) string {
	text = strings.ReplaceAll(text, "\r\n", "\n")
	text = strings.Map(func(r rune) rune {
		if r != '\n' && r != '\t' && unicode.IsControl(r) {
			return -1
		}
		return r
	}, text)
	trimmed := strings.TrimSpace(text)
	if trimmed == "" {
		return ""
	}
	if strings.ContainsRune("/!#", rune(trimmed[0])) {
		return " " + trimmed
	}
	return trimmed
}
