package voicecall

import (
	"bytes"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
)

// tail returns the complete lines appended to a file since the last read. A
// line still being written waits for its newline.
type tail struct {
	path    string
	offset  int64
	partial []byte
}

// tailFromEnd follows only what is written after this moment.
func tailFromEnd(path string) *tail {
	t := &tail{path: path}
	if info, err := os.Stat(path); err == nil {
		t.offset = info.Size()
	}
	return t
}

func (t *tail) lines() ([][]byte, error) {
	file, err := os.Open(t.path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer func() { _ = file.Close() }()
	if _, err := file.Seek(t.offset, io.SeekStart); err != nil {
		return nil, err
	}
	data, err := io.ReadAll(file)
	if err != nil {
		return nil, err
	}
	t.offset += int64(len(data))
	data = append(t.partial, data...)
	end := bytes.LastIndexByte(data, '\n')
	if end < 0 {
		t.partial = data
		return nil, nil
	}
	t.partial = append([]byte(nil), data[end+1:]...)
	return bytes.Split(data[:end], []byte("\n")), nil
}

// findTranscript returns the conversation file of a Claude session.
func findTranscript(configDir, resumeID string) (string, bool) {
	matches, err := filepath.Glob(filepath.Join(configDir, "projects", "*", resumeID+".jsonl"))
	if err != nil || len(matches) == 0 {
		return "", false
	}
	return matches[0], true
}
