// Package web serves the React SPAs embedded into the binary at build time.
// The build pipeline (`make build`, the Dockerfile, the Windows build scripts,
// justdev) copies frontend_v2/dist into ./dist and the old frontend's /lama
// build (frontend/dist-lama, built with base /lama/) into ./dist_lama before
// `go build`; this makes the single self-contained binary serve the UI, the
// old screens at /lama and the API on one origin.
package web

import (
	"embed"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strings"
)

// The web manifest (frontend_v2's phone home-screen icon) is served with its
// own type; Go's built-in table does not know the extension.
func init() {
	_ = mime.AddExtensionType(".webmanifest", "application/manifest+json")
}

// all: is required so the committed stub (.gitkeep, a dotfile) is embedded and
// the directive compiles on a fresh checkout where no real build has run yet.
//
//go:embed all:dist
var assets embed.FS

// legacyAssets is the old frontend, built with base /lama/ (its own .gitkeep
// keeps the directive compiling before any build ran).
//
//go:embed all:dist_lama
var legacyAssets embed.FS

// LegacyPrefix is where the old screens live: the emergency fallback for the
// first frontend_v2 release, switched by config web.legacy_ui.
const LegacyPrefix = "/lama"

// notBuilt is shown when the binary was compiled without a real frontend build
// (only the committed .gitkeep is present). Shipped artifacts always embed the
// real SPA, so this is dev-only; use the Vite dev server (`make web`) instead.
const notBuilt = `<!doctype html><html><body style="font-family:sans-serif;padding:2rem">
<h1>Justmart</h1><p>Frontend not built into this binary.</p>
<p>Run <code>make build</code> to embed the SPA, or use the Vite dev server (<code>make web</code>).</p>
</body></html>`

// cacheControl is a deliberately SHORT browser cache: a few seconds absorbs the
// burst of repeat requests on a page load / quick navigation, while bounding any
// post-deploy staleness (a cached index.html pointing at a new build's assets)
// to that same few-second window before the browser revalidates. A normal
// same-build load is always self-consistent (Vite content-hashes asset names).
const cacheControl = "public, max-age=5"

// Handler serves the embedded SPA: HandlerFS over the embedded dist directory.
func Handler() http.Handler {
	dist, err := fs.Sub(assets, "dist")
	if err != nil {
		panic(err) // embed guarantees the dist dir exists at compile time
	}
	return HandlerFS(dist)
}

// LegacyHandler serves the embedded old frontend (mounted under LegacyPrefix
// by Site), or nil when this binary was built without it (a plain `go build`,
// or a build recipe from before the switch): /lama then redirects to "/".
func LegacyHandler() http.Handler {
	dist, err := fs.Sub(legacyAssets, "dist_lama")
	if err != nil {
		panic(err)
	}
	if _, err := fs.Stat(dist, "index.html"); err != nil {
		return nil
	}
	return HandlerFS(dist)
}

// Site is the whole web UI: main (frontend_v2) at "/", and the old screens at
// /lama when legacyOn and a legacy build exists. legacy is a SPA served as if
// it sat at the root (HandlerFS over a vite build made with base /lama/):
// /lama/x reaches it as /x, so its deep links fall back to ITS index.html and
// its /lama/assets/* are its own files. With the fallback off (or not built)
// every /lama URL redirects to "/" (302, so turning it back on needs no
// browser cache flush). Anything else, /lamaX included, is main's.
func Site(main, legacy http.Handler, legacyOn bool) http.Handler {
	serveLegacy := legacyOn && legacy != nil
	var stripped http.Handler
	if serveLegacy {
		stripped = http.StripPrefix(LegacyPrefix, legacy)
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		if p != LegacyPrefix && !strings.HasPrefix(p, LegacyPrefix+"/") {
			main.ServeHTTP(w, r)
			return
		}
		if !serveLegacy {
			http.Redirect(w, r, "/", http.StatusFound)
			return
		}
		if p == LegacyPrefix {
			target := LegacyPrefix + "/"
			if r.URL.RawQuery != "" {
				target += "?" + r.URL.RawQuery
			}
			http.Redirect(w, r, target, http.StatusFound)
			return
		}
		stripped.ServeHTTP(w, r)
	})
}

// HandlerFS serves a built SPA from dist (its root holds index.html and
// assets/). Existing paths are served directly (FileServer sets content-type +
// caching); unknown non-asset paths fall back to index.html so client-side
// routes (createBrowserRouter) resolve on a hard refresh. Missing /assets/*
// return a real 404 rather than HTML. The browser e2e harness
// (backend/e2e/browser) passes os.DirFS over a vite build on disk, so its tests
// run the production routing without re-embedding the bundle.
func HandlerFS(dist fs.FS) http.Handler {
	fileServer := http.FileServer(http.FS(dist))
	index, indexErr := fs.ReadFile(dist, "index.html")

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upath := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if upath == "" {
			upath = "index.html"
		}
		// Serve a real embedded file when it exists.
		if f, ferr := dist.Open(upath); ferr == nil {
			_ = f.Close()
			w.Header().Set("Cache-Control", cacheControl)
			fileServer.ServeHTTP(w, r)
			return
		}
		// Missing hashed asset → real 404 (don't hand back HTML for a .js/.css).
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			http.NotFound(w, r)
			return
		}
		// SPA fallback.
		w.Header().Set("Cache-Control", cacheControl)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		if indexErr != nil {
			_, _ = w.Write([]byte(notBuilt))
			return
		}
		_, _ = w.Write(index)
	})
}
