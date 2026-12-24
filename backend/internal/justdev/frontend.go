package justdev

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
)

// DefaultCacheDir is where justdev keeps what is worth keeping between builds:
// %LOCALAPPDATA%\justdev\cache on Windows, $XDG_CACHE_HOME/justdev elsewhere.
// JUSTDEV_CACHE overrides it.
func DefaultCacheDir() string {
	if d := os.Getenv("JUSTDEV_CACHE"); d != "" {
		return d
	}
	if d := os.Getenv("LOCALAPPDATA"); d != "" {
		return filepath.Join(d, "justdev", "cache")
	}
	if d, err := os.UserCacheDir(); err == nil {
		return filepath.Join(d, "justdev")
	}
	return filepath.Join(os.TempDir(), "justdev-cache")
}

// NodeModulesKey names a node_modules cache entry: the lockfile's hash plus the
// OS and node major, since npm ci installs platform binaries (esbuild, rollup)
// and native builds for that node.
func NodeModulesKey(lockfile []byte, nodeVersion string) string {
	h := sha256.Sum256(lockfile)
	major := "node"
	if m := regexp.MustCompile(`v?(\d+)`).FindStringSubmatch(nodeVersion); m != nil {
		major = "node" + m[1]
	}
	return fmt.Sprintf("%s-%s-%s", hex.EncodeToString(h[:])[:16], runtime.GOOS, major)
}

const cacheMarker = ".justdev-complete"

// FrontendResult describes the SPA build.
type FrontendResult struct {
	Dir      string `json:"dir"`
	Cache    string `json:"node_modules_cache"`
	CacheHit bool   `json:"cache_hit"`
	// Shared lists sibling frontend folders whose deps were installed too,
	// because the built one imports code from them (frontend_v2's @gen alias
	// reads ../frontend/src/gen, whose bare imports resolve from
	// ../frontend/node_modules).
	Shared []string `json:"shared_deps,omitempty"`
	// Legacy is the second SPA built and embedded beside it ("frontend
	// build:lama" since v2.0.0), empty when the commit embeds one.
	Legacy string `json:"legacy,omitempty"`
	// Manual is the user manual built and embedded (user_manual since
	// v2.1.0), empty when the commit has none.
	Manual string `json:"manual,omitempty"`
}

var siblingRE = regexp.MustCompile(`\.\./([A-Za-z0-9_\-]+)/`)

// SiblingFrontends lists the folders next to dir (repo-relative) that dir's
// vite/ts config reaches into with ../<name>/ and that have a package-lock.json
// of their own.
func SiblingFrontends(root, dir string) []string {
	feDir := filepath.Join(root, filepath.FromSlash(dir))
	var cfgs []string
	for _, pat := range []string{"vite.config.*", "tsconfig*.json"} {
		m, _ := filepath.Glob(filepath.Join(feDir, pat))
		cfgs = append(cfgs, m...)
	}
	seen := map[string]bool{}
	var out []string
	for _, c := range cfgs {
		b, err := os.ReadFile(c)
		if err != nil {
			continue
		}
		for _, m := range siblingRE.FindAllSubmatch(b, -1) {
			name := string(m[1])
			sib := filepath.ToSlash(filepath.Join(filepath.Dir(filepath.FromSlash(dir)), name))
			if seen[sib] || sib == dir {
				continue
			}
			seen[sib] = true
			if _, err := os.Stat(filepath.Join(root, filepath.FromSlash(sib), "package-lock.json")); err == nil {
				out = append(out, sib)
			}
		}
	}
	sort.Strings(out)
	return out
}

// installDeps gives <wt>/<dir>/node_modules from the cache (npm ci on a miss).
// One cache entry = <key>/node_modules (the install itself) and
// <key>/.justdev-complete, written only once the install sits there in full:
// an entry without the marker is a half-made one and is rebuilt.
func installDeps(ctx context.Context, r *Runner, wt *Worktree, dir, cacheRoot, nodeVersion string) (cache string, hit bool, err error) {
	fe := filepath.Join(wt.Path, filepath.FromSlash(dir))
	lock, err := os.ReadFile(filepath.Join(fe, "package-lock.json"))
	if err != nil {
		return "", false, fmt.Errorf("%s has no package-lock.json (npm ci needs one): %w", dir, err)
	}
	key := NodeModulesKey(lock, nodeVersion)
	entry := filepath.Join(cacheRoot, "node_modules", key)
	cached := filepath.Join(entry, "node_modules")
	nm := filepath.Join(fe, "node_modules")

	if _, err := os.Stat(filepath.Join(entry, cacheMarker)); err == nil {
		hit = true
		r.Logf("  node_modules (%s): cache hit %s", dir, key)
	} else {
		r.Logf("  node_modules (%s): cache miss %s, running npm ci", dir, key)
		if err := r.Run(ctx, "npm ci ("+dir+")", fe, nil, "npm", "ci", "--no-audit", "--no-fund"); err != nil {
			return "", false, err
		}
		// Move the fresh install into the cache. Rename only (same volume, both
		// under the user's local app data / temp); when that is impossible the
		// install just stays in the worktree and is deleted with it.
		_ = os.RemoveAll(entry)
		moved := false
		if err := os.MkdirAll(entry, 0o755); err == nil {
			moved = os.Rename(nm, cached) == nil
		}
		if !moved {
			_ = os.RemoveAll(entry)
			r.Logf("  node_modules (%s): could not move the install into the cache; using it in place", dir)
			return "", false, nil
		}
		_ = os.WriteFile(filepath.Join(entry, cacheMarker), []byte(key+"\n"), 0o644)
	}
	// Build-tool caches inside node_modules would carry state between commits
	// that share a lockfile: drop them so every build starts clean.
	_ = os.RemoveAll(filepath.Join(cached, ".tmp"))
	_ = os.RemoveAll(filepath.Join(cached, ".vite"))
	if err := Link(cached, nm); err != nil {
		return "", false, fmt.Errorf("link %s/node_modules from the cache: %w", dir, err)
	}
	wt.track(nm)
	return cached, hit, nil
}

// buildFrontend installs the frontend's deps (through the node_modules cache),
// runs its build and copies dist into the embed dir, the way the commit's
// embed-web does: `npm ci`, `npm run build`, `rm -rf <embed>/assets`,
// `cp -r <fe>/dist/. <embed>/`.
func buildFrontend(ctx context.Context, r *Runner, wt *Worktree, rec Recipe, cacheRoot, nodeVersion string) (FrontendResult, error) {
	fe := filepath.Join(wt.Path, filepath.FromSlash(rec.FrontendDir))
	res := FrontendResult{Dir: rec.FrontendDir}
	for _, sib := range SiblingFrontends(wt.Path, rec.FrontendDir) {
		if _, _, err := installDeps(ctx, r, wt, sib, cacheRoot, nodeVersion); err != nil {
			return res, err
		}
		res.Shared = append(res.Shared, sib)
	}
	cache, hit, err := installDeps(ctx, r, wt, rec.FrontendDir, cacheRoot, nodeVersion)
	if err != nil {
		return res, err
	}
	res.Cache, res.CacheHit = cache, hit
	installed := map[string]bool{rec.FrontendDir: true}
	for _, sib := range res.Shared {
		installed[sib] = true
	}

	if err := r.Run(ctx, "npm run build ("+rec.FrontendDir+")", fe, nil, "npm", "run", "build"); err != nil {
		return res, err
	}
	dist := filepath.Join(fe, "dist")
	if _, err := os.Stat(filepath.Join(dist, "index.html")); err != nil {
		return res, fmt.Errorf("npm run build (%s) produced no dist/index.html", rec.FrontendDir)
	}
	embed := filepath.Join(wt.Path, filepath.FromSlash(rec.EmbedDir))
	_ = os.RemoveAll(filepath.Join(embed, "assets"))
	if err := CopyDir(dist, embed); err != nil {
		return res, fmt.Errorf("copy %s/dist into %s: %w", rec.FrontendDir, rec.EmbedDir, err)
	}
	if rec.LegacyDir != "" {
		if err := buildLegacy(ctx, r, wt, rec, cacheRoot, nodeVersion, installed, &res); err != nil {
			return res, err
		}
	}
	if rec.ManualDir != "" {
		if err := buildManual(ctx, r, wt, rec, cacheRoot, nodeVersion, installed, &res); err != nil {
			return res, err
		}
	}
	return res, nil
}

// buildManual builds the user manual (both variants into <manual>/dist) and
// copies it into its embed dir, as the commit's embed-web does.
func buildManual(ctx context.Context, r *Runner, wt *Worktree, rec Recipe, cacheRoot, nodeVersion string, installed map[string]bool, res *FrontendResult) error {
	if !installed[rec.ManualDir] {
		if _, _, err := installDeps(ctx, r, wt, rec.ManualDir, cacheRoot, nodeVersion); err != nil {
			return err
		}
	}
	mfe := filepath.Join(wt.Path, filepath.FromSlash(rec.ManualDir))
	label := "npm run build (" + rec.ManualDir + ")"
	if err := r.Run(ctx, label, mfe, nil, "npm", "run", "build"); err != nil {
		return err
	}
	mdist := filepath.Join(mfe, "dist")
	entries, err := os.ReadDir(mdist)
	if err != nil || len(entries) == 0 {
		return fmt.Errorf("%s produced no dist/", label)
	}
	membed := filepath.Join(wt.Path, filepath.FromSlash(rec.ManualEmbedDir))
	for _, e := range entries {
		_ = os.RemoveAll(filepath.Join(membed, e.Name()))
	}
	if err := CopyDir(mdist, membed); err != nil {
		return fmt.Errorf("copy %s/dist into %s: %w", rec.ManualDir, rec.ManualEmbedDir, err)
	}
	res.Manual = rec.ManualDir
	return nil
}

// buildLegacy builds the second SPA and copies it into its embed dir.
func buildLegacy(ctx context.Context, r *Runner, wt *Worktree, rec Recipe, cacheRoot, nodeVersion string, installed map[string]bool, res *FrontendResult) error {
	// The second SPA (the old frontend at /lama): its own npm script and output
	// folder, copied into its own embed dir, as the commit's embed-web does.
	if !installed[rec.LegacyDir] {
		if _, _, err := installDeps(ctx, r, wt, rec.LegacyDir, cacheRoot, nodeVersion); err != nil {
			return err
		}
	}
	lfe := filepath.Join(wt.Path, filepath.FromSlash(rec.LegacyDir))
	label := "npm run " + rec.LegacyScript + " (" + rec.LegacyDir + ")"
	if err := r.Run(ctx, label, lfe, nil, "npm", "run", rec.LegacyScript); err != nil {
		return err
	}
	ldist := filepath.Join(lfe, filepath.FromSlash(rec.LegacyOut))
	if _, err := os.Stat(filepath.Join(ldist, "index.html")); err != nil {
		return fmt.Errorf("%s produced no %s/index.html", label, rec.LegacyOut)
	}
	lembed := filepath.Join(wt.Path, filepath.FromSlash(rec.LegacyEmbedDir))
	_ = os.RemoveAll(filepath.Join(lembed, "assets"))
	if err := CopyDir(ldist, lembed); err != nil {
		return fmt.Errorf("copy %s/%s into %s: %w", rec.LegacyDir, rec.LegacyOut, rec.LegacyEmbedDir, err)
	}
	res.Legacy = rec.LegacyDir + " " + rec.LegacyScript
	return nil
}

// CopyDir copies src's contents into dst (dst may exist).
func CopyDir(src, dst string) error {
	return filepath.WalkDir(src, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, _ := filepath.Rel(src, p)
		target := filepath.Join(dst, rel)
		if d.IsDir() {
			return os.MkdirAll(target, 0o755)
		}
		return CopyFile(p, target)
	})
}

// CopyFile copies one file, creating the parent folder.
func CopyFile(src, dst string) error {
	if err := os.MkdirAll(filepath.Dir(dst), 0o755); err != nil {
		return err
	}
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

func trimVersion(s string) string { return strings.TrimSpace(strings.SplitN(s, "\n", 2)[0]) }
