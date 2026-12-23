package justdev

import (
	"archive/zip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"time"
)

// Pieces of a release, in build order.
const (
	PieceServer    = "server"
	PieceConnector = "connector"
	PiecePortable  = "portable"
	PieceInstaller = "installer"
)

var AllPieces = []string{PieceServer, PieceConnector, PiecePortable, PieceInstaller}

// Options for one `justdev build`.
type Options struct {
	Commit       string   // sha, tag, branch or origin/branch
	RepoDir      string   // any folder inside the repo (default: CWD)
	Out          string   // output folder (default <repo>/dist/justdev/<short>[-licensed])
	Only         []string // subset of AllPieces (empty = all)
	Licensed     bool
	Strict       bool   // a missing tool fails the build instead of skipping that piece
	KeepWorktree bool   // debug: leave the temp worktree on disk
	Frontend     string // override the detected frontend dir ("" = what the commit embeds)
	CacheDir     string // default DefaultCacheDir()
	WorkDir      string // parent of the temp worktree (default os.TempDir())
	NoFetch      bool
	Log          io.Writer
	Verbose      bool

	// afterWorktree is a test hook, called once the worktree exists.
	afterWorktree func()
}

// Piece is one entry of build.json.
type Piece struct {
	Name   string   `json:"name"`
	Status string   `json:"status"` // built | skipped
	Files  []string `json:"files,omitempty"`
	Note   string   `json:"note,omitempty"`
}

// Manifest is build.json.
type Manifest struct {
	SHA         string            `json:"sha"`
	RefAsked    string            `json:"ref_asked"`
	ResolvedAs  string            `json:"resolved_as"`
	Tag         string            `json:"tag,omitempty"`
	Version     string            `json:"version"`
	Flavor      string            `json:"flavor"` // free | licensed
	Frontend    FrontendResult    `json:"frontend"`
	Recipe      Recipe            `json:"recipe"`
	Pieces      []Piece           `json:"pieces"`
	Files       map[string]string `json:"sha256"`
	GoVersion   string            `json:"go_version"`
	NodeVersion string            `json:"node_version,omitempty"`
	NpmVersion  string            `json:"npm_version,omitempty"`
	BuiltAt     string            `json:"built_at"`
	Host        string            `json:"host"`
}

// Result is what Build hands back to the CLI.
type Result struct {
	OutDir   string
	Manifest Manifest
	Worktree string // set when KeepWorktree
}

func normalizePieces(only []string) (map[string]bool, error) {
	want := map[string]bool{}
	if len(only) == 0 {
		for _, p := range AllPieces {
			want[p] = true
		}
		return want, nil
	}
	for _, o := range only {
		for _, p := range strings.Split(o, ",") {
			p = strings.ToLower(strings.TrimSpace(p))
			if p == "" {
				continue
			}
			ok := false
			for _, a := range AllPieces {
				ok = ok || a == p
			}
			if !ok {
				return nil, fmt.Errorf("--only %q: want one of %s", p, strings.Join(AllPieces, ", "))
			}
			want[p] = true
		}
	}
	return want, nil
}

// Build checks the commit out into a temporary worktree and builds its release
// set there. The worktree is always removed (also on error and Ctrl+C) unless
// KeepWorktree.
func Build(ctx context.Context, opt Options) (res *Result, err error) {
	r := &Runner{Out: opt.Log, Verbose: opt.Verbose}
	want, err := normalizePieces(opt.Only)
	if err != nil {
		return nil, err
	}
	repoDir := opt.RepoDir
	if repoDir == "" {
		if repoDir, err = os.Getwd(); err != nil {
			return nil, err
		}
	}
	top, err := Toplevel(ctx, r, repoDir)
	if err != nil {
		return nil, err
	}
	g := Git{Dir: top, R: r}

	// 1. fetch + resolve ------------------------------------------------------
	if !opt.NoFetch {
		if g.HasRemote(ctx, "origin") {
			r.Logf("fetching origin (branches + tags)...")
			if err := g.Fetch(ctx); err != nil {
				if ctx.Err() != nil {
					return nil, ctx.Err()
				}
				r.Logf("warning: git fetch origin failed, resolving against what is here: %v", err)
			}
		} else {
			r.Logf("warning: no remote named origin, resolving locally")
		}
	}
	sha, resolvedAs, err := g.ResolveRef(ctx, opt.Commit)
	if err != nil {
		return nil, err
	}
	tags, err := g.TagsAt(ctx, sha)
	if err != nil {
		return nil, err
	}
	version, tag := VersionFor(sha, tags)
	flavor := "free"
	if opt.Licensed {
		flavor = "licensed"
	}
	r.Logf("commit   %s  (%s -> %s)", sha, opt.Commit, resolvedAs)
	r.Logf("version  %s%s", version, map[bool]string{true: "  (tag " + tag + ")", false: ""}[tag != ""])
	r.Logf("flavor   %s", flavor)

	// 2. output folder (prepared before the slow part: a bad --out fails fast) --
	out := opt.Out
	if out == "" {
		name := Short(sha)
		if opt.Licensed {
			name += "-licensed"
		}
		out = filepath.Join(top, "dist", "justdev", name)
	}
	if out, err = filepath.Abs(out); err != nil {
		return nil, err
	}
	if err := prepareOut(out); err != nil {
		return nil, err
	}

	// 3. worktree -----------------------------------------------------------------
	wt, err := AddWorktree(ctx, g, sha, opt.WorkDir)
	if err != nil {
		return nil, err
	}
	r.Logf("worktree %s", wt.Path)
	defer func() {
		if opt.KeepWorktree {
			r.Logf("keeping worktree %s (--keep-worktree); remove it with: git worktree remove --force %s", wt.Path, wt.Path)
			if res != nil {
				res.Worktree = wt.Path
			}
			return
		}
		if rmErr := wt.Remove(); rmErr != nil {
			r.Logf("warning: worktree cleanup: %v", rmErr)
		} else {
			r.Debugf("worktree removed")
		}
	}()
	if opt.afterWorktree != nil {
		opt.afterWorktree()
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	// What git reports right after checkout (line-ending normalisation can list
	// a file before anything ran): the dirty check below compares against it.
	baseline, err := g2(wt, r).out(ctx, "status", "--porcelain", "--untracked-files=no")
	if err != nil {
		return nil, err
	}

	rec, err := DetectRecipe(wt.Path)
	if err != nil {
		return nil, fmt.Errorf("read the build recipe at %s: %w", Short(sha), err)
	}
	if opt.Frontend != "" && opt.Frontend != rec.FrontendDir {
		if _, err := os.Stat(filepath.Join(wt.Path, opt.Frontend, "package.json")); err != nil {
			return nil, fmt.Errorf("--frontend %s: no package.json at this commit", opt.Frontend)
		}
		rec.Notes = append(rec.Notes, fmt.Sprintf("frontend overridden by --frontend: %s (the commit embeds %s)", opt.Frontend, rec.FrontendDir))
		rec.FrontendDir, rec.FrontendSource = opt.Frontend, "--frontend"
	}
	r.Logf("frontend %s (from %s)", rec.FrontendDir, rec.FrontendSource)
	if rec.LegacyDir != "" {
		r.Logf("frontend %s %s -> %s (the second SPA, at /lama)", rec.LegacyDir, rec.LegacyScript, rec.LegacyEmbedDir)
	}
	for _, n := range rec.Notes {
		r.Logf("note     %s", n)
	}

	m := Manifest{
		SHA: sha, RefAsked: opt.Commit, ResolvedAs: resolvedAs, Tag: tag, Version: version,
		Flavor: flavor, Recipe: rec, Files: map[string]string{},
		BuiltAt: time.Now().UTC().Format(time.RFC3339), Host: runtime.GOOS + "/" + runtime.GOARCH,
	}
	backend := filepath.Join(wt.Path, "backend")
	wtDist := filepath.Join(wt.Path, "dist")
	if err := os.MkdirAll(wtDist, 0o755); err != nil {
		return nil, err
	}
	m.GoVersion = trimVersion(must(r.Output(ctx, "go version", backend, nil, "go", "version")))
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}

	needServer := want[PieceServer] || want[PiecePortable] || (want[PieceInstaller] && !opt.Licensed)
	needConnector := want[PieceConnector] || want[PiecePortable] || (want[PieceInstaller] && !opt.Licensed)
	cacheRoot := opt.CacheDir
	if cacheRoot == "" {
		cacheRoot = DefaultCacheDir()
	}
	goEnv := []string{"GOOS=windows", "GOARCH=amd64", "CGO_ENABLED=0"}
	serverExe := "justmart.exe"
	if opt.Licensed {
		serverExe = "justmart-licensed.exe"
	}
	pieces := map[string]*Piece{}
	skip := func(name, note string) {
		pieces[name] = &Piece{Name: name, Status: "skipped", Note: note}
		r.Logf("skip     %s: %s", name, note)
	}
	built := func(name string, files ...string) {
		pieces[name] = &Piece{Name: name, Status: "built", Files: files}
	}

	// 4. licensed preflight -------------------------------------------------------
	if opt.Licensed {
		if rec.LicensedTags == "" && rec.LicenseModule == "" {
			return nil, fmt.Errorf("commit %s has no licensed flavor (no dist-windows-licensed target and no getresolved_license module in backend/go.mod)", Short(sha))
		}
		if rec.LicensedTags == "" {
			rec.LicensedTags = "license"
		}
		if rec.LicenseModule != "" && needServer {
			r.Logf("checking the private licence module %s ...", rec.LicenseModule)
			if _, err := r.Output(ctx, "go mod download (licence module)", backend, nil, "go", "mod", "download", rec.LicenseModule); err != nil {
				if ctx.Err() != nil {
					return nil, ctx.Err()
				}
				return nil, licenseAccessError(rec.LicenseModule, err)
			}
		}
	}

	// 5. frontend + server -----------------------------------------------------------
	if needServer {
		m.NodeVersion = trimVersion(must(r.Output(ctx, "node --version", wt.Path, nil, "node", "--version")))
		m.NpmVersion = trimVersion(must(r.Output(ctx, "npm --version", wt.Path, nil, "npm", "--version")))
		if m.NodeVersion == "" {
			return nil, errors.New("node was not found on PATH (needed to build the frontend)")
		}
		r.Logf("[frontend] building %s ...", rec.FrontendDir)
		fr, err := buildFrontend(ctx, r, wt, rec, cacheRoot, m.NodeVersion)
		m.Frontend = fr
		if err != nil {
			return nil, err
		}
		r.Logf("[server] go build %s (windows/amd64) ...", serverExe)
		args := []string{"build"}
		if opt.Licensed {
			args = append(args, "-tags", rec.LicensedTags)
		}
		args = append(args, "-ldflags", rec.RenderLDFlags(version), "-o", filepath.Join(wtDist, serverExe), rec.ServerPkg)
		if err := r.Run(ctx, "go build server", backend, goEnv, "go", args...); err != nil {
			return nil, err
		}
		if want[PieceServer] {
			if err := CopyFile(filepath.Join(wtDist, serverExe), filepath.Join(out, serverExe)); err != nil {
				return nil, err
			}
			built(PieceServer, serverExe)
		}
	} else {
		m.Frontend = FrontendResult{Dir: rec.FrontendDir}
	}

	// 6. connector ---------------------------------------------------------------------
	connExe := "justmart-connector.exe"
	if needConnector {
		if rec.ConnectorPkg == "" {
			if want[PieceConnector] {
				skip(PieceConnector, "this commit has no print connector (backend/cmd/connector)")
			}
		} else {
			r.Logf("[connector] go build %s ...", connExe)
			if err := r.Run(ctx, "go build connector", backend, goEnv, "go", "build", "-ldflags", rec.ConnectorLDFlags, "-o", filepath.Join(wtDist, connExe), rec.ConnectorPkg); err != nil {
				return nil, err
			}
			if want[PieceConnector] {
				// dist-connector-windows + connector.yml: exe + the files the Makefile
				// copies next to it, zipped flat as justmart-connector-<v>-windows-amd64.zip.
				stage := filepath.Join(wtDist, "connector")
				if err := CopyFile(filepath.Join(wtDist, connExe), filepath.Join(stage, connExe)); err != nil {
					return nil, err
				}
				for _, f := range rec.ConnectorFiles {
					if err := CopyFile(filepath.Join(wt.Path, filepath.FromSlash(f)), filepath.Join(stage, filepath.Base(f))); err != nil {
						return nil, fmt.Errorf("connector bundle: %w", err)
					}
				}
				zipName := fmt.Sprintf("justmart-connector-%s-windows-amd64.zip", version)
				if err := ZipDir(stage, filepath.Join(out, zipName), ""); err != nil {
					return nil, fmt.Errorf("zip connector: %w", err)
				}
				if err := CopyFile(filepath.Join(wtDist, connExe), filepath.Join(out, connExe)); err != nil {
					return nil, err
				}
				built(PieceConnector, connExe, zipName)
			}
		}
	}

	// 7. portable (the commit's own build-portable.ps1, exes prebuilt) ----------------
	if want[PiecePortable] {
		if err := buildPortable(ctx, r, wt, rec, opt, version, out, skip, built); err != nil {
			return nil, err
		}
	}

	// 8. installer (the commit's own build-windows.ps1 + Inno Setup) -------------------
	if want[PieceInstaller] {
		if err := buildInstaller(ctx, r, wt, rec, opt, version, out, cacheRoot, skip, built); err != nil {
			return nil, err
		}
	}

	// 9. the build must not have changed a tracked file --------------------------------
	dirty, err := g2(wt, r).out(ctx, "status", "--porcelain", "--untracked-files=no")
	if err != nil {
		return nil, err
	}
	if changed := newLines(baseline, dirty); changed != "" {
		return nil, fmt.Errorf("dirty build: building %s changed tracked files, so the output would not match the commit:\n%s", Short(sha), changed)
	}

	// 10. SHA256SUMS + build.json ---------------------------------------------------------
	for _, p := range AllPieces {
		if pc, ok := pieces[p]; ok {
			m.Pieces = append(m.Pieces, *pc)
		} else if !want[p] {
			m.Pieces = append(m.Pieces, Piece{Name: p, Status: "skipped", Note: "not asked for (--only)"})
		}
	}
	if err := writeSums(out, m.Files); err != nil {
		return nil, err
	}
	b, _ := json.MarshalIndent(m, "", "  ")
	if err := os.WriteFile(filepath.Join(out, "build.json"), append(b, '\n'), 0o644); err != nil {
		return nil, err
	}
	return &Result{OutDir: out, Manifest: m}, nil
}

func g2(wt *Worktree, r *Runner) Git { return Git{Dir: wt.Path, R: r} }

func must(s string, _ error) string { return s }

// newLines lists the lines of after that are not in before.
func newLines(before, after string) string {
	seen := map[string]bool{}
	for _, l := range strings.Split(before, "\n") {
		seen[strings.TrimSpace(l)] = true
	}
	var out []string
	for _, l := range strings.Split(after, "\n") {
		if l = strings.TrimSpace(l); l != "" && !seen[l] {
			out = append(out, l)
		}
	}
	return strings.Join(out, "\n")
}

func licenseAccessError(module string, err error) error {
	// Only an access problem gets the access advice: a go.mod asking for a
	// newer Go toolchain than this machine can fetch fails on the same step.
	var se *StepError
	if errors.As(err, &se) && strings.Contains(se.Tail, "toolchain") && !strings.Contains(se.Tail, module) {
		return fmt.Errorf("the licensed flavor's preflight (go mod download %s) failed, and not on the module itself:\n%w", module, err)
	}
	return fmt.Errorf(`the licensed flavor needs the private Go module %s, which could not be fetched:
%v

To get access: ask San (github.com/wargasipil) for read access to %s, then let Go reach it:
  go env -w GOPRIVATE=github.com/wargasipil/*
  gh auth setup-git        (or a git credential / ~/.netrc entry for github.com)
The module is linked into the binary at build time only; justdev never copies it into the output.`, module, err, module)
}

// prepareOut empties a previous justdev output folder, and refuses to wipe a
// folder that is not one (no build.json) unless it is empty.
func prepareOut(out string) error {
	entries, err := os.ReadDir(out)
	if err == nil && len(entries) > 0 {
		if _, err := os.Stat(filepath.Join(out, "build.json")); err != nil {
			return fmt.Errorf("--out %s is not empty and is not a justdev output (no build.json): refusing to overwrite it", out)
		}
		if err := os.RemoveAll(out); err != nil {
			return fmt.Errorf("clear previous output %s: %w", out, err)
		}
	}
	return os.MkdirAll(out, 0o755)
}

// psExe prefers PowerShell 7 (pwsh), which is what portable.yml runs the
// packaging scripts with. Windows PowerShell 5.1's Compress-Archive writes zip
// entries with backslashes (justmart-portable-1.7.0\justmart.exe), unlike the
// published release, so it is only the fallback and the caller notes it.
func psExe() (path string, legacy bool, err error) {
	if p, err := lookTool("pwsh"); err == nil {
		return p, false, nil
	}
	if runtime.GOOS == "windows" {
		if p, err := lookTool("powershell"); err == nil {
			return p, true, nil
		}
	}
	return "", false, fmt.Errorf("PowerShell: %w", errMissingTool)
}

func buildPortable(ctx context.Context, r *Runner, wt *Worktree, rec Recipe, opt Options, version, out string,
	skip func(string, string), built func(string, ...string)) error {
	if rec.PortableScript == "" {
		skip(PiecePortable, "this commit has no packaging/windows/build-portable.ps1")
		return nil
	}
	if opt.Licensed && !rec.PortableLicensedSwitch {
		skip(PiecePortable, "this commit's build-portable.ps1 has no -Licensed flavor")
		return nil
	}
	ps, legacy, err := psExe()
	if err != nil {
		if opt.Strict {
			return fmt.Errorf("portable: PowerShell not found (needed for %s)", rec.PortableScript)
		}
		skip(PiecePortable, "PowerShell not found (needed for "+rec.PortableScript+")")
		return nil
	}
	if legacy {
		r.Logf("warning: pwsh (PowerShell 7) not found, using Windows PowerShell 5.1: the portable zip's entries will use backslashes, unlike the published release")
	}
	args := []string{"-NoProfile", "-ExecutionPolicy", "Bypass", "-File", filepath.Join(wt.Path, filepath.FromSlash(rec.PortableScript)),
		"-AppVersion", version, "-Port", "8080"}
	if rec.PortableSkipExeBuild {
		args = append(args, "-SkipExeBuild") // reuse the exes built above (same flags as the script's own build)
	} else {
		// An old script runs its own `npm ci`; it must not do that through the
		// shared cache's junction.
		for _, l := range wt.links {
			_ = Unlink(l)
		}
		wt.links = nil
	}
	if opt.Licensed {
		args = append(args, "-Licensed")
	}
	r.Logf("[portable] %s ...", rec.PortableScript)
	if err := r.Run(ctx, "build-portable.ps1", wt.Path, nil, ps, args...); err != nil {
		return err
	}
	name := "justmart-portable-" + version
	if opt.Licensed {
		name = "justmart-portable-licensed-" + version
	}
	zipName := name + ".zip"
	if err := CopyFile(filepath.Join(wt.Path, "dist", zipName), filepath.Join(out, zipName)); err != nil {
		return fmt.Errorf("portable: %s was not produced: %w", zipName, err)
	}
	// portable.yml publishes <zip>.sha256 (lowercase hex, no newline): the
	// autoupdater downloads it to verify the zip before applying an update.
	sum, err := fileSHA256(filepath.Join(out, zipName))
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(out, zipName+".sha256"), []byte(sum), 0o644); err != nil {
		return err
	}
	built(PiecePortable, zipName, zipName+".sha256")
	return nil
}

func findISCC() string {
	if p, err := lookTool("iscc"); err == nil {
		return p
	}
	for _, env := range []string{"ProgramFiles(x86)", "ProgramFiles"} {
		if d := os.Getenv(env); d != "" {
			p := filepath.Join(d, "Inno Setup 6", "ISCC.exe")
			if _, err := os.Stat(p); err == nil {
				return p
			}
		}
	}
	return ""
}

func buildInstaller(ctx context.Context, r *Runner, wt *Worktree, rec Recipe, opt Options, version, out, cacheRoot string,
	skip func(string, string), built func(string, ...string)) error {
	if opt.Licensed {
		skip(PieceInstaller, "there is no licensed installer: the licensed flavor ships as the portable zip only (Makefile: dist-windows-licensed / portable-windows-licensed)")
		return nil
	}
	if rec.InstallerScript == "" {
		skip(PieceInstaller, "this commit has no packaging/windows/build-windows.ps1 + justmart.iss")
		return nil
	}
	missing := ""
	ps, _, err := psExe()
	if err != nil {
		missing = "PowerShell"
	} else if findISCC() == "" {
		missing = "Inno Setup 6 (ISCC.exe, https://jrsoftware.org/isinfo.php)"
	}
	if missing != "" {
		if opt.Strict {
			return fmt.Errorf("installer: %s not found (--strict)", missing)
		}
		skip(PieceInstaller, missing+" not found")
		return nil
	}
	// The script downloads PostgreSQL + WinSW into packaging/windows/.cache:
	// point that at justdev's cache so they are fetched once, not per build.
	dl := filepath.Join(cacheRoot, "installer-downloads")
	if err := os.MkdirAll(dl, 0o755); err == nil {
		link := filepath.Join(wt.Path, "packaging", "windows", ".cache")
		if err := Link(dl, link); err == nil {
			wt.track(link)
		}
	}
	// ISCC must be findable by the script (it looks on PATH and in Program Files).
	r.Logf("[installer] %s ...", rec.InstallerScript)
	if err := r.Run(ctx, "build-windows.ps1", wt.Path, nil, ps, "-NoProfile", "-ExecutionPolicy", "Bypass", "-File",
		filepath.Join(wt.Path, filepath.FromSlash(rec.InstallerScript)), "-AppVersion", version, "-SkipExeBuild"); err != nil {
		return err
	}
	name := "JustmartSetup-" + version + ".exe"
	if err := CopyFile(filepath.Join(wt.Path, "dist", name), filepath.Join(out, name)); err != nil {
		return fmt.Errorf("installer: %s was not produced: %w", name, err)
	}
	built(PieceInstaller, name)
	return nil
}

// ZipDir zips dir's contents. prefix "" puts entries at the zip root (what
// connector.yml's `cd dist/connector && zip -r ... .` produces).
func ZipDir(dir, zipPath, prefix string) error {
	f, err := os.Create(zipPath)
	if err != nil {
		return err
	}
	zw := zip.NewWriter(f)
	walkErr := filepath.Walk(dir, func(p string, info os.FileInfo, err error) error {
		if err != nil || info.IsDir() {
			return err
		}
		rel, _ := filepath.Rel(dir, p)
		h, err := zip.FileInfoHeader(info)
		if err != nil {
			return err
		}
		h.Name = filepath.ToSlash(filepath.Join(prefix, rel))
		h.Method = zip.Deflate
		w, err := zw.CreateHeader(h)
		if err != nil {
			return err
		}
		in, err := os.Open(p)
		if err != nil {
			return err
		}
		defer in.Close()
		_, err = io.Copy(w, in)
		return err
	})
	if err := zw.Close(); err != nil && walkErr == nil {
		walkErr = err
	}
	if err := f.Close(); err != nil && walkErr == nil {
		walkErr = err
	}
	return walkErr
}

func fileSHA256(p string) (string, error) {
	f, err := os.Open(p)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// writeSums writes SHA256SUMS (sha256sum's format) for every file in out and
// records the same sums in files.
func writeSums(out string, files map[string]string) error {
	entries, err := os.ReadDir(out)
	if err != nil {
		return err
	}
	var names []string
	for _, e := range entries {
		if e.IsDir() || e.Name() == "SHA256SUMS" || e.Name() == "build.json" {
			continue
		}
		names = append(names, e.Name())
	}
	sort.Strings(names)
	var b strings.Builder
	for _, n := range names {
		s, err := fileSHA256(filepath.Join(out, n))
		if err != nil {
			return err
		}
		files[n] = s
		fmt.Fprintf(&b, "%s  %s\n", s, n)
	}
	return os.WriteFile(filepath.Join(out, "SHA256SUMS"), []byte(b.String()), 0o644)
}
