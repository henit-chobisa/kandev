package card

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

const tid = "403d7751-8c9c-45f2-aaae-ffa2737703a2"

func card(t *testing.T, files map[string]string) string {
	t.Helper()
	root := t.TempDir()
	dir := filepath.Join(root, tid)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	for n, c := range files {
		if err := os.WriteFile(filepath.Join(dir, n), []byte(c), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return root
}

func names(fs []File) []string {
	out := []string{}
	for _, f := range fs {
		out = append(out, f.Name)
	}
	return out
}

func TestReadCard(t *testing.T) {
	root := card(t, map[string]string{
		"zeta.md": "z", "spec.md": "s", "brief.md": "b", "spec-v1.md": "old", "spec-v12.md": "old",
		"notes.txt": "x", "pr-body.md": "p", "spec-review.md": "r",
	})
	_ = os.Mkdir(filepath.Join(root, tid, "sub.md"), 0o755)
	_ = os.Symlink("/etc/hosts", filepath.Join(root, tid, "link.md"))
	big := make([]byte, maxFileBytes+1)
	_ = os.WriteFile(filepath.Join(root, tid, "big.md"), big, 0o644)

	cases := []struct {
		name string
		task string
		want []string
		err  bool
	}{
		{"order, old versions, links, dirs, big and non-md skipped", tid, []string{"brief.md", "spec.md", "spec-review.md", "pr-body.md", "zeta.md"}, false},
		{"upper-case id reads the lower-case folder", "403D7751-8C9C-45F2-AAAE-FFA2737703A2", []string{"brief.md", "spec.md", "spec-review.md", "pr-body.md", "zeta.md"}, false},
		{"no folder is an empty list", "11111111-1111-1111-1111-111111111111", []string{}, false},
		{"path trick refused", "../" + tid, nil, true},
		{"not a uuid refused", "abc", nil, true},
		{"empty refused", "", nil, true},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got, err := Read(root, c.task)
			if (err != nil) != c.err {
				t.Fatalf("err = %v, want err %v", err, c.err)
			}
			if c.err {
				return
			}
			if g := names(got); len(g) != len(c.want) || (len(g) > 0 && !equal(g, c.want)) {
				t.Fatalf("got %v, want %v", g, c.want)
			}
		})
	}
}

func equal(a, b []string) bool {
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func TestReadMedia(t *testing.T) {
	root := card(t, map[string]string{"shot.png": "png-bytes", "notes.txt": "x", "x.gif": "gif"})
	dir := filepath.Join(root, tid)
	if err := os.MkdirAll(filepath.Join(dir, "testing"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "testing", "01-run.webm"), []byte("webm-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "cap.png"), make([]byte, MaxMediaBytes), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "big.png"), make([]byte, MaxMediaBytes+1), 0o644); err != nil {
		t.Fatal(err)
	}
	outside := filepath.Join(t.TempDir(), "secret.png")
	if err := os.WriteFile(outside, []byte("secret"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(dir, "out.png")); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		name     string
		task     string
		file     string
		wantType string
		wantLen  int
		err      error
	}{
		{"ok png", tid, "shot.png", "image/png", len("png-bytes"), nil},
		{"ok webm in testing/", tid, "testing/01-run.webm", "video/webm", len("webm-bytes"), nil},
		{"dot-dot", tid, "../x.png", "", 0, ErrBadPath},
		{"absolute", tid, "/etc/x.png", "", 0, ErrBadPath},
		{"backslash", tid, `a\b.png`, "", 0, ErrBadPath},
		{"nul", tid, "a\x00.png", "", 0, ErrBadPath},
		{"empty", tid, "", "", 0, ErrBadPath},
		{"symlink out", tid, "out.png", "", 0, ErrBadPath},
		{"txt", tid, "notes.txt", "", 0, ErrType},
		{"gif", tid, "x.gif", "", 0, ErrType},
		{"over the cap", tid, "big.png", "", 0, ErrTooBig},
		{"at the cap", tid, "cap.png", "image/png", MaxMediaBytes, nil},
		{"bad task", "abc", "shot.png", "", 0, ErrBadTask},
		{"missing", tid, "nope.png", "", 0, ErrNotFound},
		{"folder", tid, "testing.png", "", 0, ErrNotFound},
	}
	if err := os.Mkdir(filepath.Join(dir, "testing.png"), 0o755); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			m, err := ReadMedia(root, c.task, c.file)
			if c.err != nil {
				if !errors.Is(err, c.err) {
					t.Fatalf("err = %v, want %v", err, c.err)
				}
				return
			}
			if err != nil {
				t.Fatalf("err = %v", err)
			}
			if m.Type != c.wantType || len(m.Body) != c.wantLen {
				t.Fatalf("got %s %d bytes, want %s %d", m.Type, len(m.Body), c.wantType, c.wantLen)
			}
		})
	}
}
