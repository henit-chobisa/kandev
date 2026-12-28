package webapp

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func TestHandlerServesStaticAssetBeforeRouteClassification(t *testing.T) {
	t.Parallel()

	handler := NewHandler(fstest.MapFS{
		"index.html":             {Data: []byte("<html><head></head><body></body></html>")},
		"fonts/seti/seti.woff":   {Data: []byte("font")},
		"assets/index-abc123.js": {Data: []byte("console.log('ok')")},
	})

	resp := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/fonts/seti/seti.woff", nil)
	handler.ServeHTTP(resp, req)

	if resp.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", resp.Code, http.StatusOK)
	}
	if got := strings.TrimSpace(resp.Body.String()); got != "font" {
		t.Fatalf("body = %q, want font", got)
	}
}

func TestHandlerServesWebManifestWithManifestContentType(t *testing.T) {
	t.Parallel()

	handler := NewHandler(fstest.MapFS{
		"index.html":           {Data: []byte("<html><head></head><body></body></html>")},
		"manifest.webmanifest": {Data: []byte(`{"name":"Kandev"}`)},
	})

	resp := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/manifest.webmanifest", nil)
	handler.ServeHTTP(resp, req)

	if resp.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", resp.Code, http.StatusOK)
	}
	if got := resp.Header().Get("Content-Type"); got != "application/manifest+json" {
		t.Fatalf("Content-Type = %q, want application/manifest+json", got)
	}
}

func TestHandlerInjectsBootPayloadForSPARoutes(t *testing.T) {
	t.Parallel()

	handler := NewHandler(fstest.MapFS{
		"index.html": {Data: []byte("<html><head></head><body><div id=\"root\"></div></body></html>")},
	})

	resp := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/t/task-1", nil)
	handler.ServeHTTP(resp, req)

	body := resp.Body.String()
	if resp.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d body=%s", resp.Code, http.StatusOK, body)
	}
	if !strings.Contains(body, bootPayloadGlobal) {
		t.Fatalf("body missing boot payload: %s", body)
	}
	if !strings.Contains(body, `"taskId":"task-1"`) {
		t.Fatalf("body missing task route params: %s", body)
	}
	if got := resp.Header().Get("Cache-Control"); got != "no-store" {
		t.Fatalf("Cache-Control = %q, want no-store", got)
	}
}

func TestHandlerReturnsNotFoundForAPIMiss(t *testing.T) {
	t.Parallel()

	handler := NewHandler(fstest.MapFS{
		"index.html": {Data: []byte("<html><head></head><body></body></html>")},
	})

	resp := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/unknown", nil)
	handler.ServeHTTP(resp, req)

	if resp.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d", resp.Code, http.StatusNotFound)
	}
}

func TestHandlerServesServiceWorkerWithRevalidationHeaders(t *testing.T) {
	t.Parallel()

	handler := NewHandler(fstest.MapFS{
		"index.html": {Data: []byte("<html><head></head><body></body></html>")},
		"sw.js":      {Data: []byte("self.skipWaiting()")},
	})

	resp := httptest.NewRecorder()
	handler.ServeHTTP(resp, httptest.NewRequest(http.MethodGet, "/sw.js", nil))

	if resp.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", resp.Code, http.StatusOK)
	}
	if got := resp.Header().Get("Cache-Control"); got != "no-cache" {
		t.Fatalf("Cache-Control = %q, want no-cache", got)
	}
	if got := resp.Header().Get("Service-Worker-Allowed"); got != "/" {
		t.Fatalf("Service-Worker-Allowed = %q, want /", got)
	}
	if got := resp.Header().Get("Content-Type"); !strings.HasPrefix(got, "text/javascript") {
		t.Fatalf("Content-Type = %q, want text/javascript", got)
	}
}

func TestHandlerRevalidatesManifestButKeepsAssetsImmutable(t *testing.T) {
	t.Parallel()

	handler := NewHandler(fstest.MapFS{
		"index.html":                {Data: []byte("<html><head></head><body></body></html>")},
		"manifest.webmanifest":      {Data: []byte(`{"name":"Kandev"}`)},
		"assets/index-abc123.js":    {Data: []byte("1")},
		"thinking-board/index.html": {Data: []byte("<html></html>")},
	})

	for path, want := range map[string]string{
		"/manifest.webmanifest":      "no-cache",
		"/thinking-board/index.html": "no-cache",
		"/assets/index-abc123.js":    "public, max-age=31536000, immutable",
	} {
		resp := httptest.NewRecorder()
		handler.ServeHTTP(resp, httptest.NewRequest(http.MethodGet, path, nil))
		if got := resp.Header().Get("Cache-Control"); got != want {
			t.Fatalf("%s Cache-Control = %q, want %q", path, got, want)
		}
	}
}

func TestHandlerDoesNotFallBackToSPAShellForMissingServiceWorker(t *testing.T) {
	t.Parallel()

	handler := NewHandler(fstest.MapFS{
		"index.html": {Data: []byte("<html><head></head><body></body></html>")},
	})

	resp := httptest.NewRecorder()
	handler.ServeHTTP(resp, httptest.NewRequest(http.MethodGet, "/sw.js", nil))

	if resp.Code != http.StatusNotFound {
		t.Fatalf("status = %d, want %d (a worker URL must never answer with the HTML shell)", resp.Code, http.StatusNotFound)
	}
}

func TestHandlerServesPrecompressedAssets(t *testing.T) {
	t.Parallel()

	handler := NewHandler(fstest.MapFS{
		"index.html":           {Data: []byte("<html></html>")},
		"assets/app-1.js":      {Data: []byte("plain")},
		"assets/app-1.js.br":   {Data: []byte("brotli")},
		"assets/app-1.js.gz":   {Data: []byte("gzip")},
		"assets/only-gz.js":    {Data: []byte("plain")},
		"assets/only-gz.js.gz": {Data: []byte("gzip")},
		"fonts/a.woff2":        {Data: []byte("font")},
	})

	cases := []struct {
		name, path, accept, wantBody, wantEncoding string
	}{
		{"brotli preferred", "/assets/app-1.js", "gzip, deflate, br", "brotli", "br"},
		{"gzip when brotli refused", "/assets/app-1.js", "gzip, br;q=0", "gzip", "gzip"},
		{"gzip only sibling", "/assets/only-gz.js", "br, gzip", "gzip", "gzip"},
		{"identity without accept", "/assets/app-1.js", "", "plain", ""},
		{"no sibling stays plain", "/fonts/a.woff2", "br, gzip", "font", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			req := httptest.NewRequest(http.MethodGet, tc.path, nil)
			if tc.accept != "" {
				req.Header.Set("Accept-Encoding", tc.accept)
			}
			resp := httptest.NewRecorder()
			handler.ServeHTTP(resp, req)

			if got := resp.Body.String(); got != tc.wantBody {
				t.Fatalf("body = %q, want %q", got, tc.wantBody)
			}
			if got := resp.Header().Get("Content-Encoding"); got != tc.wantEncoding {
				t.Fatalf("Content-Encoding = %q, want %q", got, tc.wantEncoding)
			}
			if got := resp.Header().Get("Vary"); got != "Accept-Encoding" {
				t.Fatalf("Vary = %q, want Accept-Encoding", got)
			}
			if got := resp.Header().Get("Cache-Control"); got != "public, max-age=31536000, immutable" {
				t.Fatalf("Cache-Control = %q", got)
			}
			if tc.path != "/fonts/a.woff2" && resp.Header().Get("Content-Type") != "text/javascript; charset=utf-8" {
				t.Fatalf("Content-Type = %q", resp.Header().Get("Content-Type"))
			}
		})
	}
}
