package voicecall

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// HookPath is where the hidden Claude asks for a permission.
const HookPath = "/api/v1/voice-call/hook"

const (
	hookSecretHeader   = "X-Kandev-Call"
	hookEventName      = "PermissionRequest"
	hookTimeoutSeconds = 600
)

// writeSettings writes the one settings file of a call: the profile's own
// settings plus the permission hook. Claude reads only one --settings.
func writeSettings(dir string, profileSettings []string, hookURL, secret string) (string, error) {
	merged := map[string]interface{}{}
	for _, value := range profileSettings {
		loaded, err := loadSettings(value)
		if err != nil {
			return "", err
		}
		mergeSettings(merged, loaded)
	}
	mergeSettings(merged, map[string]interface{}{"hooks": map[string]interface{}{
		hookEventName: []interface{}{map[string]interface{}{
			"matcher": "*",
			"hooks": []interface{}{map[string]interface{}{
				"type":    "http",
				"url":     hookURL,
				"headers": map[string]interface{}{hookSecretHeader: secret},
				"timeout": hookTimeoutSeconds,
			}},
		}},
	}})
	data, err := json.Marshal(merged)
	if err != nil {
		return "", fmt.Errorf("encode call settings: %w", err)
	}
	path := filepath.Join(dir, "settings.json")
	if err := os.WriteFile(path, data, 0o600); err != nil {
		return "", fmt.Errorf("write call settings: %w", err)
	}
	return path, nil
}

// loadSettings reads a --settings value: inline JSON or a file path.
func loadSettings(value string) (map[string]interface{}, error) {
	data := []byte(value)
	if !strings.HasPrefix(strings.TrimSpace(value), "{") {
		content, err := os.ReadFile(value)
		if err != nil {
			return nil, fmt.Errorf("read the profile's --settings: %w", err)
		}
		data = content
	}
	settings := map[string]interface{}{}
	if err := json.Unmarshal(data, &settings); err != nil {
		return nil, fmt.Errorf("parse the profile's --settings: %w", err)
	}
	return settings, nil
}

// mergeSettings merges objects key by key and appends lists, so no hook the
// profile configured is lost.
func mergeSettings(into, from map[string]interface{}) {
	for key, value := range from {
		switch typed := value.(type) {
		case map[string]interface{}:
			if existing, ok := into[key].(map[string]interface{}); ok {
				mergeSettings(existing, typed)
				continue
			}
		case []interface{}:
			if existing, ok := into[key].([]interface{}); ok {
				into[key] = append(existing, typed...)
				continue
			}
		}
		into[key] = value
	}
}
