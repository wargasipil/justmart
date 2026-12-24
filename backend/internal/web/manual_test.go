package web

import (
	"net/http"
	"strings"
	"testing"
	"testing/fstest"
)

// manualFS is a built manual: both variants, each a SPA with its own assets.
func manualFS() fstest.MapFS {
	return fstest.MapFS{
		"apotek/index.html":      {Data: []byte("<title>apotek</title>")},
		"apotek/assets/a-1.js":   {Data: []byte("apotek()")},
		"apotek/shots/x.webp":    {Data: []byte("RIFF")},
		"toko/index.html":        {Data: []byte("<title>toko</title>")},
		"toko/assets/t-1.js":     {Data: []byte("toko()")},
		"toko/shots/retail.webp": {Data: []byte("RIFF")},
	}
}

// The manual ships no videos (San's decision for v2.1.0): /manual/videos/...
// is a 404 in every shop, even when a stale videos folder sits in the
// embedded build, never a video and never a manual page.
//
// acceptance: MAN-17
func TestManual_ServesNoVideos(t *testing.T) {
	t.Parallel()
	stale := manualFS()
	stale["videos/faq.webm"] = &fstest.MapFile{Data: []byte("WEBM")}
	for _, dist := range []fstest.MapFS{manualFS(), stale} {
		for _, own := range manualVariants {
			h := Manual(dist, own)
			for _, p := range []string{"/manual/videos/faq.webm", "/manual/videos/can-an-order-be-cancelled.webm", "/manual/videos/"} {
				if code, body, _ := get(t, h, p); code != http.StatusNotFound || strings.Contains(body, "WEBM") {
					t.Fatalf("own=%s %s: %d %q", own, p, code, body)
				}
			}
		}
	}
}

// /manual sends a shop to its own type's build; each build serves its pages
// (SPA fallback) and its own files.
//
// acceptance: MAN-3
func TestManual_RedirectsToOwnTypeAndServesBothBuilds(t *testing.T) {
	t.Parallel()
	for own, title := range map[string]string{"apotek": "apotek", "toko": "toko"} {
		h := Manual(manualFS(), own)
		for _, p := range []string{"/manual", "/manual/", "/manual/restoran/", "/manual/x/kasir"} {
			code, _, hdr := get(t, h, p)
			if code != http.StatusFound || hdr.Get("Location") != "/manual/"+own+"/" {
				t.Fatalf("own=%s %s: %d %q", own, p, code, hdr.Get("Location"))
			}
		}
		// A build's base without the slash goes to the folder (its router's base).
		if code, _, hdr := get(t, h, "/manual/"+own+"?q=1"); code != http.StatusFound || hdr.Get("Location") != "/manual/"+own+"/?q=1" {
			t.Fatalf("own=%s base: %d %q", own, code, hdr.Get("Location"))
		}
		for _, p := range []string{"/manual/" + own + "/", "/manual/" + own + "/kasir", "/manual/" + own + "/laporan-keuangan"} {
			if code, body, _ := get(t, h, p); code != http.StatusOK || !strings.Contains(body, "<title>"+title+"</title>") {
				t.Fatalf("%s: %d %q", p, code, body)
			}
		}
	}
	// Both builds stay reachable from either shop (a link to the other type's
	// page is not broken), each with its own assets.
	h := Manual(manualFS(), "toko")
	if code, body, _ := get(t, h, "/manual/apotek/resep"); code != http.StatusOK || !strings.Contains(body, "apotek") {
		t.Fatalf("other build: %d %q", code, body)
	}
	if code, body, _ := get(t, h, "/manual/toko/assets/t-1.js"); code != http.StatusOK || body != "toko()" {
		t.Fatalf("toko asset: %d %q", code, body)
	}
	if code, _, _ := get(t, h, "/manual/toko/assets/a-1.js"); code != http.StatusNotFound {
		t.Fatalf("an apotek asset must not resolve in toko: %d", code)
	}
	if code, body, _ := get(t, h, "/manual/toko/shots/retail.webp"); code != http.StatusOK || body != "RIFF" {
		t.Fatalf("shot: %d %q", code, body)
	}
}

// Built without the manual (a plain `go build`): /manual goes to the app.
//
// acceptance: MAN-3
func TestManual_NotBuilt(t *testing.T) {
	t.Parallel()
	if ManualVariant("pharmacy") != "apotek" || ManualVariant("retail") != "toko" || ManualVariant("restaurant") != "toko" {
		t.Fatal("ManualVariant")
	}
	if ManualFS() != nil {
		// The embed dir holds a real build (make build ran): nothing to check here.
		t.Skip("this tree embeds a real manual build")
	}
	h := Manual(nil, "toko")
	for _, p := range []string{"/manual", "/manual/toko/kasir"} {
		if code, _, hdr := get(t, h, p); code != http.StatusFound || hdr.Get("Location") != "/" {
			t.Fatalf("%s: %d %q", p, code, hdr.Get("Location"))
		}
	}
}
