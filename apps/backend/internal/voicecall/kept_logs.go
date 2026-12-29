package voicecall

import (
	"os"
	"path/filepath"
	"slices"
	"time"

	"go.uber.org/zap"
)

const (
	debugLogName = "debug.log"
	keptLogs     = 5
)

func (s *Service) keptLogsDir() string { return filepath.Join(s.deps.DataDir, "voice-call-logs") }

// keepDebugLog saves the debug log of a call that went wrong. It is the only
// place Claude writes why a connection closed. The newest few are kept.
func (s *Service) keepDebugLog(callDir string, endedAt time.Time) {
	from := filepath.Join(callDir, debugLogName)
	if _, err := os.Stat(from); err != nil {
		return // the call failed before Claude wrote anything
	}
	dir := s.keptLogsDir()
	err := os.MkdirAll(dir, 0o700)
	if err == nil {
		err = os.Rename(from, filepath.Join(dir, endedAt.Format("20060102-150405.000")+".log"))
	}
	if err != nil {
		s.logger.Warn("failed to keep the voice call debug log", zap.Error(err))
		return
	}
	logs, _ := filepath.Glob(filepath.Join(dir, "*.log"))
	slices.Sort(logs)
	for len(logs) > keptLogs {
		_ = os.Remove(logs[0])
		logs = logs[1:]
	}
}
