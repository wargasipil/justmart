package web

import (
	"io"
	"io/fs"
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

// site is the shipped layout: frontend_v2 at "/" and the old screens (a vite
// build made with base /lama/, served as if at the root) behind /lama.
func site(legacyOn bool) http.Handler {
	main := HandlerFS(fstest.MapFS{
		"index.html":   {Data: []byte("<!doctype html><title>v2</title>")},
		"assets/v2.js": {Data: []byte("v2()")},
		"favicon.svg":  {Data: []byte("<svg>v2</svg>")},
	})
	legacy := HandlerFS(fstest.MapFS{
		"index.html":    {Data: []byte(`<!doctype html><title>lama</title><script src="/lama/assets/old.js"></script>`)},
		"assets/old.js": {Data: []byte("old()")},
		"favicon.svg":   {Data: []byte("<svg>old</svg>")},
	})
	return Site(main, legacy, legacyOn)
}

// frontend_v2 is the app at "/": its routes and deep links fall back to ITS
// index.html, and /lamaX (not the /lama folder) is one of its routes too.
//
// acceptance: SHIP-1
func TestSite_V2AtRoot(t *testing.T) {
	t.Parallel()
	for _, on := range []bool{true, false} {
		h := site(on)
		for _, p := range []string{"/", "/pos", "/purchasing/new", "/inventory/batches?x=1", "/lamaran"} {
			if code, body, _ := get(t, h, p); code != http.StatusOK || !strings.Contains(body, "<title>v2</title>") {
				t.Fatalf("legacy=%v %s: %d %q", on, p, code, body)
			}
		}
		if code, body, _ := get(t, h, "/assets/v2.js"); code != http.StatusOK || body != "v2()" {
			t.Fatalf("v2 asset: %d %q", code, body)
		}
		if code, _, _ := get(t, h, "/assets/old.js"); code != http.StatusNotFound {
			t.Fatalf("an old asset must not resolve at the root: %d", code)
		}
	}
}

// With web.legacy_ui on, /lama and every deep link under it serve the OLD
// app's index.html, and /lama/assets/* are the old build's own files.
//
// acceptance: SHIP-1
func TestSite_LegacyOn(t *testing.T) {
	t.Parallel()
	h := site(true)
	for _, p := range []string{"/lama/", "/lama/login", "/lama/pos", "/lama/inventory/batches", "/lama/orders/abc?print=1"} {
		if code, body, _ := get(t, h, p); code != http.StatusOK || !strings.Contains(body, "<title>lama</title>") {
			t.Fatalf("%s: %d %q", p, code, body)
		}
	}
	if code, body, hdr := get(t, h, "/lama/assets/old.js"); code != http.StatusOK || body != "old()" || hdr.Get("Cache-Control") != cacheControl {
		t.Fatalf("old asset: %d %q %q", code, body, hdr.Get("Cache-Control"))
	}
	if code, body, _ := get(t, h, "/lama/favicon.svg"); code != http.StatusOK || body != "<svg>old</svg>" {
		t.Fatalf("old favicon: %d %q", code, body)
	}
	// A missing hashed asset of the old build is a real 404, not HTML.
	if code, body, _ := get(t, h, "/lama/assets/gone.js"); code != http.StatusNotFound || strings.Contains(body, "<title>") {
		t.Fatalf("missing old asset: %d %q", code, body)
	}
	// "/lama" without the slash goes to the folder (its router's basename).
	code, _, hdr := get(t, h, "/lama?next=pos")
	if code != http.StatusFound || hdr.Get("Location") != "/lama/?next=pos" {
		t.Fatalf("/lama: %d %q", code, hdr.Get("Location"))
	}
}

// With web.legacy_ui off (or a binary built without the old screens) every
// /lama URL sends the browser to "/", never a blank page or the v2 fallback
// rendered under a /lama URL.
//
// acceptance: SHIP-2
func TestSite_LegacyOff(t *testing.T) {
	t.Parallel()
	notBuilt := Site(HandlerFS(fstest.MapFS{"index.html": {Data: []byte("<title>v2</title>")}}), nil, true)
	for name, h := range map[string]http.Handler{"off": site(false), "not built": notBuilt} {
		for _, p := range []string{"/lama", "/lama/", "/lama/pos", "/lama/assets/old.js"} {
			code, _, hdr := get(t, h, p)
			if code != http.StatusFound || hdr.Get("Location") != "/" {
				t.Fatalf("%s %s: %d %q", name, p, code, hdr.Get("Location"))
			}
		}
	}
}

// A plain `go build` (no frontend builds copied in) embeds only the .gitkeep
// stubs: LegacyHandler then reports none, so /lama redirects instead of
// serving the "not built" notice.
func TestLegacyHandler_NotBuilt(t *testing.T) {
	t.Parallel()
	if _, err := fs.Stat(legacyAssets, "dist_lama/index.html"); err == nil {
		t.Skip("this binary has a real /lama build embedded")
	}
	if LegacyHandler() != nil {
		t.Fatal("LegacyHandler() should be nil without an embedded build")
	}
}
