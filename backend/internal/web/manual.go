package web

import (
	"embed"
	"io/fs"
	"net/http"
	"strings"
)

// The user manual (user_manual/, Vite + MDX): ONE source built twice, each
// build under its own base path, copied by the build pipeline into
// ./dist_manual before `go build`:
//
//	dist_manual/apotek/  -> /manual/apotek/  (pharmacy shops)
//	dist_manual/toko/    -> /manual/toko/    (retail shops)
//	dist_manual/videos/  -> /manual/videos/  (FAQ videos both builds play)
//
// /manual sends a shop to its own type's build. The manual is for frontend_v2
// only; the old screens at /lama link to none.
//
//go:embed all:dist_manual
var manualAssets embed.FS

// ManualPrefix is where the manual lives.
const ManualPrefix = "/manual"

// ManualVariant is the manual build for a business type ("pharmacy" ->
// "apotek"). A restaurant has no manual of its own yet: it gets the shop one.
func ManualVariant(businessType string) string {
	if businessType == "pharmacy" {
		return "apotek"
	}
	return "toko"
}

// manualVariants are the builds the manual has.
var manualVariants = []string{"apotek", "toko"}

// ManualFS is the embedded manual, or nil when this binary was built without
// it (a plain `go build`, or a build recipe from before the manual).
func ManualFS() fs.FS {
	dist, err := fs.Sub(manualAssets, "dist_manual")
	if err != nil {
		panic(err) // embed guarantees the dir exists at compile time
	}
	for _, v := range manualVariants {
		if _, err := fs.Stat(dist, v+"/index.html"); err == nil {
			return dist
		}
	}
	return nil
}

// Manual serves the manual from dist (its root holds apotek/ and toko/, each a
// vite build made with base /manual/<variant>/) for a shop whose own build is
// own ("apotek" | "toko"):
//
//   - /manual and /manual/            -> 302 /manual/<own>/
//   - /manual/<variant>               -> 302 /manual/<variant>/ (the build's base)
//   - /manual/<variant>/...           -> that build, as a SPA: a page path
//     (/manual/toko/kasir) gets its index.html, /manual/toko/assets/* its files
//   - /manual/<anything else>/...     -> 302 /manual/<own>/
//
// Without a manual (dist nil) every /manual URL sends the browser to "/".
// A browser keeps a link's #section across these redirects.
func Manual(dist fs.FS, own string) http.Handler {
	if dist == nil {
		return http.RedirectHandler("/", http.StatusFound)
	}
	builds := map[string]http.Handler{}
	for _, v := range manualVariants {
		sub, err := fs.Sub(dist, v)
		if err != nil {
			continue
		}
		if _, err := fs.Stat(sub, "index.html"); err != nil {
			continue
		}
		builds[v] = http.StripPrefix(ManualPrefix+"/"+v, HandlerFS(sub))
	}
	// The FAQ videos both builds play, stored once (dist/videos): plain files,
	// no SPA fallback, so a missing one is a 404.
	var videos http.Handler
	if sub, err := fs.Sub(dist, "videos"); err == nil {
		if _, err := fs.Stat(dist, "videos"); err == nil {
			videos = http.StripPrefix(ManualPrefix+"/videos", http.FileServerFS(sub))
		}
	}
	home := ManualPrefix + "/" + own + "/"
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		rest := strings.TrimPrefix(r.URL.Path, ManualPrefix)
		rest = strings.TrimPrefix(rest, "/")
		variant, _, hasSlash := strings.Cut(rest, "/")
		h, ok := builds[variant]
		switch {
		case variant == "videos" && hasSlash && videos != nil:
			videos.ServeHTTP(w, r)
		case !ok:
			http.Redirect(w, r, home, http.StatusFound)
		case !hasSlash:
			target := ManualPrefix + "/" + variant + "/"
			if r.URL.RawQuery != "" {
				target += "?" + r.URL.RawQuery
			}
			http.Redirect(w, r, target, http.StatusFound)
		default:
			h.ServeHTTP(w, r)
		}
	})
}
