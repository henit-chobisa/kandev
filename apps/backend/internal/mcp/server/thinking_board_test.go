package mcp

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestReadBoardCode(t *testing.T) {
	outside := t.TempDir()
	root := t.TempDir()
	write := func(path, text string) {
		require.NoError(t, os.MkdirAll(filepath.Dir(path), 0o755))
		require.NoError(t, os.WriteFile(path, []byte(text), 0o600))
	}
	write(filepath.Join(root, "src", "main.go"), "one\ntwo\n"+strings.Repeat("x", 900)+"\n")
	write(filepath.Join(root, ".env.local"), "KEY=1\n")
	write(filepath.Join(root, "photo.png"), "\xff\xfe\n")
	write(filepath.Join(outside, "private.txt"), "private\n")
	require.NoError(t, os.Symlink(filepath.Join(outside, "private.txt"), filepath.Join(root, "link.txt")))
	require.NoError(t, os.Symlink(filepath.Join(root, ".env.local"), filepath.Join(root, "plain.txt")))

	code, err := readBoardCode(root, "src/main.go", 2, 3)
	require.NoError(t, err)
	require.Equal(t, "src/main.go", code.File)
	require.Equal(t, 2, code.From)
	require.Equal(t, []string{"two", strings.Repeat("x", boardLineLength)}, code.Lines)

	cases := []struct {
		name, file string
		from, to   int
		says       string
	}{
		{"a missing file", "gone.go", 1, 2, "no file"},
		{"a path out of the workspace", "../" + filepath.Base(outside) + "/private.txt", 1, 1, "outside|no file"},
		{"a link out of the workspace", "link.txt", 1, 1, "outside"},
		{"a file of secrets", ".env.local", 1, 1, "secrets"},
		{"a link to a file of secrets", "plain.txt", 1, 1, "secrets"},
		{"a picture", "photo.png", 1, 1, "as text"},
		{"a folder", "src", 1, 1, "as text"},
		{"too many lines", "src/main.go", 1, 121, "range"},
		{"lines past the end", "src/main.go", 50, 60, "no line 50"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := readBoardCode(root, tc.file, tc.from, tc.to)
			require.Error(t, err)
			require.Regexp(t, tc.says, err.Error())
		})
	}
}

func TestFindPicture(t *testing.T) {
	task := t.TempDir()
	repo := filepath.Join(task, "repo")
	write := func(path string) string {
		require.NoError(t, os.MkdirAll(filepath.Dir(path), 0o755))
		require.NoError(t, os.WriteFile(path, []byte("x"), 0o600))
		return path
	}
	write(filepath.Join(task, ".kandev-workspace.json"))
	inRepo := write(filepath.Join(repo, "in.png"))
	beside := write(filepath.Join(task, "shots", "page.png"))

	for name, tc := range map[string]struct{ file, want string }{
		"in the repository":     {"in.png", inRepo},
		"beside the repository": {"shots/page.png", beside},
		"by its full path":      {beside, beside},
		"nowhere":               {"gone.png", ""},
	} {
		t.Run(name, func(t *testing.T) {
			node := map[string]any{"file": tc.file}
			err := findPictures(repo, []any{node})
			if tc.want == "" {
				require.ErrorContains(t, err, "there is no picture")
				return
			}
			require.NoError(t, err)
			require.Equal(t, tc.want, node["file"])
		})
	}
}
