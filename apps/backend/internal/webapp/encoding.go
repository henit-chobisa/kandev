package webapp

import (
	"io/fs"
	"net/http"
	"strconv"
	"strings"
)

// assetEncodings lists the precompressed siblings the web build writes beside
// each text asset, in server preference order.
var assetEncodings = []struct {
	token, suffix string
}{
	{"br", ".br"},
	{"gzip", ".gz"},
}

// openEncoded opens the precompressed sibling of name that the request
// accepts, and sets Content-Encoding for it. Every asset response varies on
// Accept-Encoding, because an asset with a sibling answers differently per
// client; an asset without one is served unencoded.
func (h *Handler) openEncoded(w http.ResponseWriter, r *http.Request, name string) (fs.File, fs.FileInfo, bool) {
	w.Header().Add("Vary", "Accept-Encoding")
	accepted := acceptedEncodings(r.Header.Get("Accept-Encoding"))
	for _, encoding := range assetEncodings {
		if !accepted[encoding.token] {
			continue
		}
		file, err := h.assets.Open(name + encoding.suffix)
		if err != nil {
			continue
		}
		stat, err := file.Stat()
		if err != nil || stat.IsDir() {
			_ = file.Close()
			continue
		}
		w.Header().Set("Content-Encoding", encoding.token)
		return file, stat, true
	}
	return nil, nil, false
}

// acceptedEncodings returns the content codings an Accept-Encoding header
// allows: every listed coding whose q value is above zero. A wildcard is not
// expanded; browsers always name br and gzip.
func acceptedEncodings(header string) map[string]bool {
	accepted := make(map[string]bool)
	for _, part := range strings.Split(header, ",") {
		fields := strings.Split(strings.TrimSpace(part), ";")
		token := strings.ToLower(strings.TrimSpace(fields[0]))
		if token == "" {
			continue
		}
		quality := 1.0
		for _, param := range fields[1:] {
			key, value, found := strings.Cut(strings.TrimSpace(param), "=")
			if !found || strings.TrimSpace(key) != "q" {
				continue
			}
			parsed, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
			if err != nil {
				parsed = 0
			}
			quality = parsed
		}
		if quality > 0 {
			accepted[token] = true
		}
	}
	return accepted
}
