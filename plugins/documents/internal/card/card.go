// Package card reads the markdown files of one card folder.
package card

import (
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

// ErrBadTask means the task id is not a UUID.
var ErrBadTask = errors.New("task id is not a valid id")

// maxFileBytes caps one document. A card file is a few KB; this stops a huge
// file from filling the browser.
const maxFileBytes = 1 << 20

var (
	// A task id is a UUID. Anything else is refused before it touches a path.
	taskIDRe = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)
	// Old versions: spec-v1.md, spec-v12.md.
	oldVersionRe = regexp.MustCompile(`-v[0-9]+\.md$`)
	// Order of the files the Dev Loop writes; any other file follows by name.
	fileOrder = []string{"brief", "locked-decisions", "spec", "design-note", "spec-review", "build-details", "pr-body"}
)

// File is one markdown file of a card folder.
type File struct {
	Name     string `json:"name"`
	Content  string `json:"content"`
	Modified string `json:"modified"`
}

func ValidTaskID(id string) bool { return taskIDRe.MatchString(id) }

func rank(name string) int {
	base := strings.TrimSuffix(name, ".md")
	for i, n := range fileOrder {
		if n == base {
			return i
		}
	}
	return len(fileOrder)
}

// Read returns the .md files directly inside root/<taskID>, never anything
// outside that folder: symlinks, subfolders and old versions are skipped.
func Read(root, taskID string) ([]File, error) {
	if !ValidTaskID(taskID) {
		return nil, ErrBadTask
	}
	dir := filepath.Join(root, strings.ToLower(taskID))
	entries, err := os.ReadDir(dir)
	if os.IsNotExist(err) {
		return []File{}, nil
	}
	if err != nil {
		return nil, err
	}
	out := []File{}
	for _, e := range entries {
		name := e.Name()
		if !strings.HasSuffix(name, ".md") || oldVersionRe.MatchString(name) {
			continue
		}
		info, err := os.Lstat(filepath.Join(dir, name))
		if err != nil || !info.Mode().IsRegular() || info.Size() > maxFileBytes {
			continue
		}
		b, err := os.ReadFile(filepath.Join(dir, name))
		if err != nil {
			continue
		}
		out = append(out, File{Name: name, Content: string(b), Modified: info.ModTime().UTC().Format(time.RFC3339)})
	}
	sort.SliceStable(out, func(i, j int) bool {
		ri, rj := rank(out[i].Name), rank(out[j].Name)
		if ri != rj {
			return ri < rj
		}
		return out[i].Name < out[j].Name
	})
	return out, nil
}

// Errors of ReadMedia. The webhook maps each one to an HTTP status.
var (
	ErrBadPath  = errors.New("bad file path")
	ErrNotFound = errors.New("no such file")
	ErrTooBig   = errors.New("file is over 4,000,000 bytes; open it from the card folder")
	ErrType     = errors.New("only png, jpg, jpeg, webm and mp4 files")
)

// MaxMediaBytes caps one media file. The plugin, the host relay and the
// browser each hold the whole file in memory.
const MaxMediaBytes = 4_000_000

var mediaTypes = map[string]string{
	".png":  "image/png",
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".webm": "video/webm",
	".mp4":  "video/mp4",
}

// Media is one image or video file and its content type.
type Media struct {
	Type string
	Body []byte
}

// ReadMedia returns one image or video inside root/<taskID>. file is a path
// relative to that folder; it can never resolve outside it, even through a
// symlink.
func ReadMedia(root, taskID, file string) (Media, error) {
	if !ValidTaskID(taskID) {
		return Media{}, ErrBadTask
	}
	if !filepath.IsLocal(file) || strings.ContainsAny(file, "\\\x00") {
		return Media{}, ErrBadPath
	}
	typ, ok := mediaTypes[strings.ToLower(filepath.Ext(file))]
	if !ok {
		return Media{}, ErrType
	}
	dir, err := os.OpenRoot(filepath.Join(root, strings.ToLower(taskID)))
	if errors.Is(err, fs.ErrNotExist) {
		return Media{}, ErrNotFound
	}
	if err != nil {
		return Media{}, err
	}
	defer dir.Close()
	f, err := dir.Open(filepath.Clean(file))
	if errors.Is(err, fs.ErrNotExist) {
		return Media{}, ErrNotFound
	}
	if err != nil {
		return Media{}, ErrBadPath
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return Media{}, ErrNotFound
	}
	body, err := io.ReadAll(io.LimitReader(f, MaxMediaBytes+1))
	if err != nil {
		return Media{}, err
	}
	if len(body) > MaxMediaBytes {
		return Media{}, ErrTooBig
	}
	return Media{Type: typ, Body: body}, nil
}
