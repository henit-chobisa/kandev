package handlers

import (
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
)

// maxSpecFileBytes caps one spec file so a stray large file never rides the
// Todos tab's response.
const maxSpecFileBytes = 1 << 20

var (
	// specLinePattern finds the "Spec: <path>" line of a task description.
	specLinePattern = regexp.MustCompile(`(?mi)^[ \t]*spec:[ \t]*(.+?)[ \t]*$`)
	// specFileNamePattern names the only files served: core.md and T1.md..TN.md.
	specFileNamePattern = regexp.MustCompile(`^(?i:core|t([1-9][0-9]{0,2}))\.md$`)
)

type taskSpecFile struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

type taskSpecFilesResponse struct {
	Folder string         `json:"folder"`
	Files  []taskSpecFile `json:"files"`
}

// httpListTaskSpecFiles serves GET /api/v1/tasks/:id/spec-files: the spec
// files (core.md, T1.md..TN.md) of the folder named by the task's own
// description line "Spec: <absolute path or ~/path>". Read-only. Files are
// opened through an os.Root on that folder, so no name or symlink reaches
// outside it. A task with no such line, or a folder that cannot be read,
// answers an empty list, and the Todos tab keeps its flat list.
func (h *TaskHandlers) httpListTaskSpecFiles(c *gin.Context) {
	task, err := h.service.GetTask(c.Request.Context(), c.Param("id"))
	if err != nil {
		handleNotFound(c, h.logger, err, "task not found")
		return
	}
	folder := specFolderFromDescription(task.Description)
	resp := taskSpecFilesResponse{Folder: folder, Files: []taskSpecFile{}}
	if folder != "" {
		files, readErr := readSpecFolder(folder)
		if readErr != nil {
			h.logger.Debug("read task spec folder", zap.String("task_id", task.ID), zap.Error(readErr))
		}
		resp.Files = files
	}
	c.JSON(http.StatusOK, resp)
}

// specFolderFromDescription returns the cleaned absolute folder of the first
// "Spec:" line whose value is an absolute path or a ~/ path, else "".
func specFolderFromDescription(description string) string {
	for _, match := range specLinePattern.FindAllStringSubmatch(description, -1) {
		value := strings.Trim(match[1], "`'\"")
		if strings.HasPrefix(value, "~/") {
			home, err := os.UserHomeDir()
			if err != nil {
				continue
			}
			value = filepath.Join(home, value[2:])
		}
		if filepath.IsAbs(value) {
			return filepath.Clean(value)
		}
	}
	return ""
}

// readSpecFolder reads core.md and T<n>.md from folder, core first, then
// tasks by number. Files that escape the folder, are not regular files or
// are too large are skipped.
func readSpecFolder(folder string) ([]taskSpecFile, error) {
	files := []taskSpecFile{}
	root, err := os.OpenRoot(folder)
	if err != nil {
		return files, err
	}
	defer func() { _ = root.Close() }()
	dir, err := root.Open(".")
	if err != nil {
		return files, err
	}
	entries, err := dir.ReadDir(-1)
	_ = dir.Close()
	if err != nil {
		return files, err
	}
	for _, entry := range entries {
		if !specFileNamePattern.MatchString(entry.Name()) {
			continue
		}
		content, readErr := readSpecFile(root, entry.Name())
		if readErr != nil {
			continue
		}
		files = append(files, taskSpecFile{Name: entry.Name(), Content: content})
	}
	sort.Slice(files, func(i, j int) bool { return specFileOrder(files[i].Name) < specFileOrder(files[j].Name) })
	return files, nil
}

func readSpecFile(root *os.Root, name string) (string, error) {
	file, err := root.Open(name)
	if err != nil {
		return "", err
	}
	defer func() { _ = file.Close() }()
	info, err := file.Stat()
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", fs.ErrInvalid
	}
	if info.Size() > maxSpecFileBytes {
		return "", errors.New("spec file too large")
	}
	data, err := io.ReadAll(io.LimitReader(file, maxSpecFileBytes))
	if err != nil {
		return "", err
	}
	return string(data), nil
}

// specFileOrder sorts core.md first (0), then T<n>.md by n.
func specFileOrder(name string) int {
	match := specFileNamePattern.FindStringSubmatch(name)
	if match == nil || match[1] == "" {
		return 0
	}
	n, _ := strconv.Atoi(match[1])
	return n
}
