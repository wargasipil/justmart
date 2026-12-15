package web

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
)

func get(t *testing.T, h http.Handler, path string) (int, string, http.Header) {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	body, _ := io.ReadAll(rec.Result().Body)
	return rec.Code, string(body), rec.Header()
}

func TestHandlerFS(t *testing.T) {
	t.Parallel()
	h := HandlerFS(fstest.MapFS{
		"index.html":      {Data: []byte("<!doctype html><div id=root></div>")},
		"assets/app-1.js": {Data: []byte("console.log(1)")},
	})

	// A real file is served as itself, with the short cache header.
	code, body, hdr := get(t, h, "/assets/app-1.js")
	if code != http.StatusOK || body != "console.log(1)" {
		t.Fatalf("asset: %d %q", code, body)
	}
	if hdr.Get("Cache-Control") != cacheControl {
		t.Fatalf("asset cache-control = %q", hdr.Get("Cache-Control"))
	}

	// A client route falls back to index.html.
	code, body, hdr = get(t, h, "/purchasing/new")
	if code != http.StatusOK || !strings.Contains(body, "id=root") {
		t.Fatalf("fallback: %d %q", code, body)
	}
	if !strings.HasPrefix(hdr.Get("Content-Type"), "text/html") {
		t.Fatalf("fallback content-type = %q", hdr.Get("Content-Type"))
	}

	// "/" is index.html.
	if code, body, _ = get(t, h, "/"); code != http.StatusOK || !strings.Contains(body, "id=root") {
		t.Fatalf("root: %d %q", code, body)
	}

	// A missing hashed asset is a real 404, never HTML.
	if code, body, _ = get(t, h, "/assets/gone-2.js"); code != http.StatusNotFound || strings.Contains(body, "id=root") {
		t.Fatalf("missing asset: %d %q", code, body)
	}
}

// Without an index.html (only the committed .gitkeep stub) a page request gets
// the "not built" notice instead of an empty page.
func TestHandlerFS_NotBuilt(t *testing.T) {
	t.Parallel()
	h := HandlerFS(fstest.MapFS{".gitkeep": {Data: nil}})
	code, body, _ := get(t, h, "/products")
	if code != http.StatusOK || !strings.Contains(body, "Frontend not built") {
		t.Fatalf("not built: %d %q", code, body)
	}
}
