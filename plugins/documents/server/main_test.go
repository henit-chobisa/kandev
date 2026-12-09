package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/kdlbs/kandev/pluginsdk"

	"kandev-plugin-documents/internal/card"
)

const tid = "403d7751-8c9c-45f2-aaae-ffa2737703a2"

func cardRoot(t *testing.T, files map[string]string) string {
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

func TestWebhook(t *testing.T) {
	root := cardRoot(t, map[string]string{"brief.md": "hello", "run.webm": "webm", "notes.txt": "x"})
	if err := os.WriteFile(filepath.Join(root, tid, "big.png"), make([]byte, card.MaxMediaBytes+1), 0o644); err != nil {
		t.Fatal(err)
	}
	p := &docsPlugin{root: root}
	cases := []struct {
		name  string
		key   string
		query string
		code  int32
		ctype string
	}{
		{"ok", "docs", "task=" + tid, 200, "application/json"},
		{"bad id", "docs", "task=..%2F..", 400, ""},
		{"missing id", "docs", "", 400, ""},
		{"unknown key", "other", "task=" + tid, 404, ""},
		{"media ok", "media", "task=" + tid + "&file=run.webm", 200, "video/webm"},
		{"media bad task", "media", "task=abc&file=run.webm", 400, ""},
		{"media bad path", "media", "task=" + tid + "&file=..%2Fx.png", 400, ""},
		{"media missing", "media", "task=" + tid + "&file=nope.png", 404, ""},
		{"media too big", "media", "task=" + tid + "&file=big.png", 413, ""},
		{"media bad type", "media", "task=" + tid + "&file=notes.txt", 415, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r, err := p.HandleWebhook(context.Background(), &pluginsdk.WebhookRequest{WebhookKey: c.key, Method: "GET", Query: c.query})
			if err != nil || r.Status != c.code {
				t.Fatalf("status = %v err %v, want %d", r, err, c.code)
			}
			if c.ctype != "" && r.Headers["Content-Type"] != c.ctype {
				t.Fatalf("Content-Type = %q, want %q", r.Headers["Content-Type"], c.ctype)
			}
			if c.key == "media" && c.code == 200 {
				if string(r.Body) != "webm" || r.Headers["Cache-Control"] != "no-store" || r.Headers["X-Content-Type-Options"] != "nosniff" {
					t.Fatalf("media reply = %v %q", r.Headers, r.Body)
				}
				return
			}
			if c.code != 200 {
				var e struct{ Error string }
				if err := json.Unmarshal(r.Body, &e); err != nil || e.Error == "" {
					t.Fatalf("error body = %s", r.Body)
				}
			}
			if c.code == 200 {
				var out struct{ Files []card.File }
				if err := json.Unmarshal(r.Body, &out); err != nil || len(out.Files) != 1 || out.Files[0].Content != "hello" {
					t.Fatalf("body = %s", r.Body)
				}
			}
		})
	}
}
