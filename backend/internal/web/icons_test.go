package web

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The app icon files frontend_v2 ships (public/ is copied into every build as
// is) are served at the root with the right types: the tab icon, the phone
// home-screen icon and the web manifest.
//
// acceptance: BRAND-2
func TestAppIconFilesAreServed(t *testing.T) {
	public := filepath.Join("..", "..", "..", "frontend_v2", "public")
	h := HandlerFS(os.DirFS(public))
	get := func(p string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, p, nil))
		return rec
	}
	for p, ctype := range map[string]string{
		"/favicon.svg":          "image/svg+xml",
		"/app-icon.svg":         "image/svg+xml",
		"/favicon-16.png":       "image/png",
		"/favicon-32.png":       "image/png",
		"/apple-touch-icon.png": "image/png",
		"/icon-192.png":         "image/png",
		"/icon-512.png":         "image/png",
		"/manifest.webmanifest": "application/manifest+json",
	} {
		rec := get(p)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: %d", p, rec.Code)
		}
		if got := rec.Header().Get("Content-Type"); !strings.HasPrefix(got, ctype) {
			t.Fatalf("%s: content-type %q, want %q", p, got, ctype)
		}
	}
	// The tab icon is the SMALL receipt drawing, not a per-type glyph.
	if body := get("/favicon.svg").Body.String(); !strings.Contains(body, `d="M33 18h54v84`) {
		t.Fatalf("/favicon.svg is not the Justmart receipt icon:\n%s", body)
	}
	var m struct {
		Name  string `json:"name"`
		Icons []struct {
			Src string `json:"src"`
		} `json:"icons"`
	}
	if err := json.Unmarshal(get("/manifest.webmanifest").Body.Bytes(), &m); err != nil {
		t.Fatal(err)
	}
	if m.Name != "Justmart" || len(m.Icons) != 2 {
		t.Fatalf("manifest: %+v", m)
	}
	for _, i := range m.Icons {
		if rec := get(i.Src); rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "image/png" {
			t.Fatalf("manifest icon %s: %d %s", i.Src, rec.Code, rec.Header().Get("Content-Type"))
		}
	}
}
