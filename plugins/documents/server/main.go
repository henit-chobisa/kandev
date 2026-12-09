// Command kandev-plugin-documents serves the Documents panel. The browser
// cannot read the disk, so two webhooks read a card's folder under
// ~/Documents/projects/factory: docs returns its markdown files and media
// returns one image or video.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/url"
	"os"
	"path/filepath"

	"kandev-plugin-documents/internal/card"

	"github.com/kdlbs/kandev/pluginsdk"
)

type docsPlugin struct {
	pluginsdk.UnimplementedPlugin
	root string
}

var _ pluginsdk.Plugin = (*docsPlugin)(nil)

func reply(code int32, v any) *pluginsdk.WebhookResponse {
	b, _ := json.Marshal(v)
	return &pluginsdk.WebhookResponse{Status: code, Headers: map[string]string{"Content-Type": "application/json"}, Body: b}
}

func (p *docsPlugin) HandleWebhook(_ context.Context, req *pluginsdk.WebhookRequest) (*pluginsdk.WebhookResponse, error) {
	switch req.WebhookKey {
	case "docs":
		return p.handleDocs(req), nil
	case "media":
		return p.handleMedia(req), nil
	}
	return reply(404, map[string]string{"error": "unknown webhook"}), nil
}

func (p *docsPlugin) handleDocs(req *pluginsdk.WebhookRequest) *pluginsdk.WebhookResponse {
	q, err := url.ParseQuery(req.Query)
	if err != nil {
		return reply(400, map[string]string{"error": "could not read the query"})
	}
	files, err := card.Read(p.root, q.Get("task"))
	if errors.Is(err, card.ErrBadTask) {
		return reply(400, map[string]string{"error": err.Error()})
	}
	if err != nil {
		return reply(500, map[string]string{"error": "could not read the card folder"})
	}
	return reply(200, map[string]any{"files": files})
}

func mediaStatus(err error) int32 {
	switch {
	case errors.Is(err, card.ErrBadTask), errors.Is(err, card.ErrBadPath):
		return 400
	case errors.Is(err, card.ErrNotFound):
		return 404
	case errors.Is(err, card.ErrTooBig):
		return 413
	case errors.Is(err, card.ErrType):
		return 415
	}
	return 500
}

func (p *docsPlugin) handleMedia(req *pluginsdk.WebhookRequest) *pluginsdk.WebhookResponse {
	q, err := url.ParseQuery(req.Query)
	if err != nil {
		return reply(400, map[string]string{"error": "could not read the query"})
	}
	m, err := card.ReadMedia(p.root, q.Get("task"), q.Get("file"))
	if err != nil {
		code := mediaStatus(err)
		msg := err.Error()
		if code == 500 {
			msg = "could not read the file"
		}
		return reply(code, map[string]string{"error": msg})
	}
	return &pluginsdk.WebhookResponse{
		Status: 200,
		Headers: map[string]string{
			"Content-Type":           m.Type,
			"Cache-Control":          "no-store",
			"X-Content-Type-Options": "nosniff",
		},
		Body: m.Body,
	}
}

func main() {
	root := os.Getenv("KANDEV_DOCUMENTS_ROOT")
	if root == "" {
		home, _ := os.UserHomeDir()
		root = filepath.Join(home, "Documents", "projects", "factory")
	}
	log.Printf("documents: ready")
	pluginsdk.Serve(&docsPlugin{root: root})
}
