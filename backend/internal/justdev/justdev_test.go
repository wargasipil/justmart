package justdev

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// fixture is a tiny git repo with an origin (a bare repo next to it), a tagged
// commit, a local branch and a branch that only exists on origin.
type fixture struct {
	t      *testing.T
	dir    string // the clone
	origin string
	first  string // sha tagged v1.2.0 and release-x
	second string // sha of local branch "feature"
	remote string // sha of origin/remote-only
	r      *Runner
}

func gitT(t *testing.T, dir string, args ...string) string {
	t.Helper()
	c := exec.Command("git", args...)
	c.Dir = dir
	c.Env = append(os.Environ(),
		"GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t",
		"GIT_CONFIG_GLOBAL="+os.DevNull, "GIT_CONFIG_NOSYSTEM=1")
	out, err := c.CombinedOutput()
	require.NoError(t, err, "git %v: %s", args, out)
	return strings.TrimSpace(string(out))
}

func newFixture(t *testing.T) *fixture {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not on PATH")
	}
	root := t.TempDir()
	f := &fixture{t: t, dir: filepath.Join(root, "repo"), origin: filepath.Join(root, "origin.git"), r: &Runner{}}
	gitT(t, root, "init", "-q", "--bare", "-b", "main", f.origin)
	gitT(t, root, "init", "-q", "-b", "main", f.dir)
	write := func(name, body string) {
		require.NoError(t, os.MkdirAll(filepath.Dir(filepath.Join(f.dir, name)), 0o755))
		require.NoError(t, os.WriteFile(filepath.Join(f.dir, name), []byte(body), 0o644))
	}
	write("README", "one\n")
	gitT(t, f.dir, "add", "-A")
	gitT(t, f.dir, "commit", "-q", "-m", "one")
	f.first = gitT(t, f.dir, "rev-parse", "HEAD")
	gitT(t, f.dir, "tag", "-a", "v1.2.0", "-m", "v1.2.0")
	gitT(t, f.dir, "tag", "release-x")
	gitT(t, f.dir, "remote", "add", "origin", f.origin)
	gitT(t, f.dir, "push", "-q", "origin", "main", "--tags")

	// A branch pushed to origin then deleted locally = "no local checkout".
	gitT(t, f.dir, "checkout", "-q", "-b", "remote-only")
	write("R", "r\n")
	gitT(t, f.dir, "add", "-A")
	gitT(t, f.dir, "commit", "-q", "-m", "remote")
	f.remote = gitT(t, f.dir, "rev-parse", "HEAD")
	gitT(t, f.dir, "push", "-q", "origin", "remote-only")
	gitT(t, f.dir, "checkout", "-q", "main")
	gitT(t, f.dir, "branch", "-q", "-D", "remote-only")

	gitT(t, f.dir, "checkout", "-q", "-b", "feature")
	write("F", "f\n")
	gitT(t, f.dir, "add", "-A")
	gitT(t, f.dir, "commit", "-q", "-m", "feature")
	f.second = gitT(t, f.dir, "rev-parse", "HEAD")
	gitT(t, f.dir, "checkout", "-q", "main")
	return f
}

func (f *fixture) git() Git { return Git{Dir: f.dir, R: f.r} }

// acceptance: JUSTDEV-1
func TestResolveRef(t *testing.T) {
	f := newFixture(t)
	ctx := context.Background()
	g := f.git()
	require.NoError(t, g.Fetch(ctx))

	cases := map[string]string{
		f.first:       f.first,  // full sha
		f.first[:8]:   f.first,  // short sha
		"v1.2.0":      f.first,  // annotated tag -> its commit, not the tag object
		"release-x":   f.first,  // lightweight tag
		"main":        f.first,  // local branch
		"feature":     f.second, // another local branch
		"origin/main": f.first,  // remote-tracking branch
		"remote-only": f.remote, // only on origin -> origin/remote-only
		"HEAD":        f.first,
	}
	for ref, want := range cases {
		got, _, err := g.ResolveRef(ctx, ref)
		require.NoError(t, err, ref)
		require.Equal(t, want, got, ref)
	}
	_, as, err := g.ResolveRef(ctx, "remote-only")
	require.NoError(t, err)
	require.Equal(t, "origin/remote-only", as)

	for _, bad := range []string{"no-such-branch", "deadbeef00", "", "--all"} {
		_, _, err := g.ResolveRef(ctx, bad)
		require.Error(t, err, bad)
	}
	_, _, err = g.ResolveRef(ctx, "no-such-branch")
	require.Contains(t, err.Error(), `unknown ref "no-such-branch"`)
}

// acceptance: JUSTDEV-2
func TestVersionFor(t *testing.T) {
	sha := "0123456789abcdef0123456789abcdef01234567"
	cases := []struct {
		tags    []string
		version string
		tag     string
	}{
		{nil, "dev-0123456", ""},
		{[]string{"v1.7.0"}, "1.7.0", "v1.7.0"},
		{[]string{"v1.10.0", "v1.9.2"}, "1.10.0", "v1.10.0"}, // numeric, not string, order
		{[]string{"release-x", "v1.2.0"}, "1.2.0", "v1.2.0"}, // a release tag wins
		{[]string{"release-x"}, "release-x", "release-x"},
		{[]string{"v1.8.0-rc1"}, "v1.8.0-rc1", "v1.8.0-rc1"}, // not a release tag: kept verbatim
	}
	for _, c := range cases {
		v, tag := VersionFor(sha, c.tags)
		require.Equal(t, c.version, v, "%v", c.tags)
		require.Equal(t, c.tag, tag, "%v", c.tags)
	}

	f := newFixture(t)
	tags, err := f.git().TagsAt(context.Background(), f.first)
	require.NoError(t, err)
	v, _ := VersionFor(f.first, tags)
	require.Equal(t, "1.2.0", v)
	tags, err = f.git().TagsAt(context.Background(), f.second)
	require.NoError(t, err)
	v, _ = VersionFor(f.second, tags)
	require.Equal(t, "dev-"+f.second[:7], v)
}

// writeTree lays out files (path -> body) under a temp root.
func writeTree(t *testing.T, files map[string]string) string {
	root := t.TempDir()
	for p, body := range files {
		full := filepath.Join(root, filepath.FromSlash(p))
		require.NoError(t, os.MkdirAll(filepath.Dir(full), 0o755))
		require.NoError(t, os.WriteFile(full, []byte(body), 0o644))
	}
	return root
}

const oldMakefile = "VERSION ?= dev\r\nGO_LDFLAGS := -s -w -X main.version=$(VERSION)\r\n\r\n" +
	"embed-web:\r\n\tnpm --prefix frontend ci\r\n\tnpm --prefix frontend run build\r\n\trm -rf backend/internal/web/dist/assets\r\n\tcp -r frontend/dist/. backend/internal/web/dist/\r\n\r\n" +
	"dist-windows: embed-web\r\n\t@mkdir -p dist\r\n\tGOOS=windows GOARCH=amd64 $(GO_BACKEND) build -ldflags \"$(GO_LDFLAGS)\" -o ../dist/justmart.exe ./cmd/server\r\n\r\n" +
	"dist-windows-licensed: embed-web\r\n\tGOOS=windows GOARCH=amd64 $(GO_BACKEND) build -tags license -ldflags \"$(GO_LDFLAGS)\" -o ../dist/justmart-licensed.exe ./cmd/server\r\n\r\n" +
	"dist-connector-windows:\r\n\t@mkdir -p dist/connector\r\n\tGOOS=windows GOARCH=amd64 $(GO_BACKEND) build -ldflags \"-s -w\" -o ../dist/connector/justmart-connector.exe ./cmd/connector\r\n" +
	"\tcp backend/cmd/connector/config.yaml.example dist/connector/\r\n\tcp backend/cmd/connector/start.bat dist/connector/\r\n"

func baseTree() map[string]string {
	return map[string]string{
		"frontend/package.json":                     "{}",
		"backend/internal/web/dist/.gitkeep":        "",
		"backend/cmd/server/main.go":                "package main\n\nvar version = \"dev\"\n\nfunc main() {}\n",
		"backend/go.mod":                            "module github.com/justmart/backend\n\nrequire (\n\tgithub.com/wargasipil/getresolved_license v1.0.0\n)\n",
		"backend/cmd/connector/main.go":             "package main\n",
		"packaging/windows/build-portable.ps1":      "param([switch] $SkipExeBuild, [switch] $Licensed)\n",
		"packaging/windows/build-windows.ps1":       "param()\n",
		"packaging/windows/justmart.iss":            "",
		"backend/cmd/connector/start.bat":           "",
		"backend/cmd/connector/config.yaml.example": "",
	}
}

// acceptance: JUSTDEV-3
func TestDetectRecipe_OldFrontend(t *testing.T) {
	files := baseTree()
	files["Makefile"] = oldMakefile
	rec, err := DetectRecipe(writeTree(t, files))
	require.NoError(t, err)
	require.Equal(t, "frontend", rec.FrontendDir)
	require.Equal(t, "Makefile embed-web", rec.FrontendSource)
	require.Equal(t, "backend/internal/web/dist", rec.EmbedDir)
	require.Equal(t, "./cmd/server", rec.ServerPkg)
	require.Equal(t, "-s -w -X main.version=1.7.0", rec.RenderLDFlags("1.7.0"))
	require.Equal(t, "main.version", rec.VersionSymbol)
	require.Equal(t, "license", rec.LicensedTags)
	require.Equal(t, "github.com/wargasipil/getresolved_license", rec.LicenseModule)
	require.Equal(t, "./cmd/connector", rec.ConnectorPkg)
	require.Equal(t, []string{"backend/cmd/connector/config.yaml.example", "backend/cmd/connector/start.bat"}, rec.ConnectorFiles)
	require.True(t, rec.PortableSkipExeBuild)
	require.True(t, rec.PortableLicensedSwitch)
	require.Equal(t, "packaging/windows/build-windows.ps1", rec.InstallerScript)
	require.Empty(t, rec.Notes)
	require.Empty(t, rec.LegacyDir, "a v1.x commit embeds one SPA")
}

// v2.0.0's embed-web builds two SPAs: frontend_v2 at "/" and the old frontend
// built for /lama. The recipe must read both, and still read a v1.x commit
// (above) as the single old SPA. The real Makefile of this checkout is read
// too, so the shipped recipe cannot drift from what justdev understands.
//
// acceptance: SHIP-6
func TestDetectRecipe_TwoSPAs(t *testing.T) {
	files := baseTree()
	files["frontend_v2/package.json"] = "{}"
	files["backend/internal/web/dist_lama/.gitkeep"] = ""
	mf := strings.ReplaceAll(oldMakefile, "npm --prefix frontend run build", "npm --prefix frontend_v2 run build")
	mf = strings.ReplaceAll(mf, "cp -r frontend/dist/. backend/internal/web/dist/",
		"cp -r frontend_v2/dist/. backend/internal/web/dist/\r\n\tnpm --prefix frontend run build:lama\r\n\tcp -r frontend/dist-lama/. backend/internal/web/dist_lama/")
	files["Makefile"] = mf
	rec, err := DetectRecipe(writeTree(t, files))
	require.NoError(t, err)
	require.Equal(t, "frontend_v2", rec.FrontendDir)
	require.Equal(t, "backend/internal/web/dist", rec.EmbedDir)
	require.Equal(t, "frontend", rec.LegacyDir)
	require.Equal(t, "build:lama", rec.LegacyScript)
	require.Equal(t, "dist-lama", rec.LegacyOut)
	require.Equal(t, "backend/internal/web/dist_lama", rec.LegacyEmbedDir)

	// The embed dir must exist at the commit (its .gitkeep is committed).
	delete(files, "backend/internal/web/dist_lama/.gitkeep")
	_, err = DetectRecipe(writeTree(t, files))
	require.ErrorContains(t, err, "dist_lama")

	// This checkout's own Makefile.
	root, err := filepath.Abs(filepath.Join("..", "..", ".."))
	require.NoError(t, err)
	rec, err = DetectRecipe(root)
	require.NoError(t, err)
	require.Equal(t, "frontend_v2", rec.FrontendDir)
	require.Equal(t, "frontend", rec.LegacyDir)
	require.Equal(t, "build:lama", rec.LegacyScript)
	require.Equal(t, "dist-lama", rec.LegacyOut)
	require.Equal(t, "backend/internal/web/dist_lama", rec.LegacyEmbedDir)
}

// v2.1.0's embed-web also builds the user manual (user_manual -> dist_manual).
// Its lines must not be taken for the app's own build (npm --prefix ... run
// build, cp -r .../dist/.), an older commit without them builds as before, and
// this checkout's Makefile is read the same way.
//
// acceptance: MAN-9
func TestDetectRecipe_Manual(t *testing.T) {
	files := baseTree()
	files["frontend_v2/package.json"] = "{}"
	files["user_manual/package.json"] = "{}"
	files["backend/internal/web/dist_lama/.gitkeep"] = ""
	files["backend/internal/web/dist_manual/.gitkeep"] = ""
	mf := strings.ReplaceAll(oldMakefile, "npm --prefix frontend run build", "npm --prefix frontend_v2 run build")
	mf = strings.ReplaceAll(mf, "cp -r frontend/dist/. backend/internal/web/dist/",
		strings.Join([]string{
			"cp -r frontend_v2/dist/. backend/internal/web/dist/",
			"npm --prefix frontend run build:lama",
			"cp -r frontend/dist-lama/. backend/internal/web/dist_lama/",
			"npm --prefix user_manual ci",
			"npm --prefix user_manual run build",
			"rm -rf backend/internal/web/dist_manual",
			"mkdir -p backend/internal/web/dist_manual",
			"cp -r user_manual/dist/. backend/internal/web/dist_manual/",
		}, string([]byte{13, 10, 9})))
	files["Makefile"] = mf
	rec, err := DetectRecipe(writeTree(t, files))
	require.NoError(t, err)
	require.Equal(t, "frontend_v2", rec.FrontendDir)
	require.Equal(t, "backend/internal/web/dist", rec.EmbedDir)
	require.Equal(t, "frontend", rec.LegacyDir)
	require.Equal(t, "backend/internal/web/dist_lama", rec.LegacyEmbedDir)
	require.Equal(t, "user_manual", rec.ManualDir)
	require.Equal(t, "backend/internal/web/dist_manual", rec.ManualEmbedDir)

	// The embed dir must exist at the commit (its .gitkeep is committed).
	delete(files, "backend/internal/web/dist_manual/.gitkeep")
	_, err = DetectRecipe(writeTree(t, files))
	require.ErrorContains(t, err, "dist_manual")

	// A v2.0.x commit (no manual lines) has none.
	files["Makefile"] = strings.ReplaceAll(oldMakefile, "npm --prefix frontend run build", "npm --prefix frontend_v2 run build")
	rec, err = DetectRecipe(writeTree(t, files))
	require.NoError(t, err)
	require.Empty(t, rec.ManualDir)

	// This checkout's own Makefile.
	root, err := filepath.Abs(filepath.Join("..", "..", ".."))
	require.NoError(t, err)
	rec, err = DetectRecipe(root)
	require.NoError(t, err)
	require.Equal(t, "frontend_v2", rec.FrontendDir)
	require.Equal(t, "backend/internal/web/dist", rec.EmbedDir)
	require.Equal(t, "user_manual", rec.ManualDir)
	require.Equal(t, "backend/internal/web/dist_manual", rec.ManualEmbedDir)
}

// acceptance: JUSTDEV-3
func TestDetectRecipe_FrontendV2AndMovedVersion(t *testing.T) {
	files := baseTree()
	files["frontend_v2/package.json"] = "{}"
	files["backend/internal/server/version.go"] = "package server\n\nvar Version = \"dev\"\n"
	mf := strings.ReplaceAll(oldMakefile, "npm --prefix frontend", "npm --prefix frontend_v2")
	mf = strings.ReplaceAll(mf, "cp -r frontend/dist/.", "cp -r frontend_v2/dist/.")
	mf = strings.ReplaceAll(mf, "-X main.version=$(VERSION)", "-X github.com/justmart/backend/internal/server.Version=$(VERSION)")
	files["Makefile"] = mf
	rec, err := DetectRecipe(writeTree(t, files))
	require.NoError(t, err)
	require.Equal(t, "frontend_v2", rec.FrontendDir)
	require.Equal(t, "github.com/justmart/backend/internal/server.Version", rec.VersionSymbol)
	require.Equal(t, "-s -w -X github.com/justmart/backend/internal/server.Version=dev-abc", rec.RenderLDFlags("dev-abc"))
	require.Empty(t, rec.Notes, "the moved symbol is declared, so no warning")
}

// acceptance: JUSTDEV-3
func TestDetectRecipe_OldCommitsAndErrors(t *testing.T) {
	// No Makefile, no connector, no packaging: defaults, and those pieces absent.
	files := map[string]string{
		"frontend/package.json":              "{}",
		"backend/internal/web/dist/.gitkeep": "",
		"backend/cmd/server/main.go":         "package main\nvar version = \"dev\"\n",
	}
	rec, err := DetectRecipe(writeTree(t, files))
	require.NoError(t, err)
	require.Equal(t, "frontend", rec.FrontendDir)
	require.Equal(t, "default", rec.FrontendSource)
	require.Equal(t, "", rec.ConnectorPkg)
	require.Equal(t, "", rec.PortableScript)
	require.Equal(t, "", rec.InstallerScript)
	require.Equal(t, "", rec.LicensedTags)

	// The Makefile names a frontend the commit does not have.
	files = baseTree()
	files["Makefile"] = strings.ReplaceAll(oldMakefile, "frontend", "frontend_v3")
	_, err = DetectRecipe(writeTree(t, files))
	require.ErrorContains(t, err, `frontend "frontend_v3"`)

	// A renamed version variable is reported, not silently ignored.
	files = baseTree()
	files["Makefile"] = oldMakefile
	files["backend/cmd/server/main.go"] = "package main\nvar buildVersion = \"dev\"\n"
	rec, err = DetectRecipe(writeTree(t, files))
	require.NoError(t, err)
	require.Len(t, rec.Notes, 1)
	require.Contains(t, rec.Notes[0], "main.version not found")
}

// acceptance: JUSTDEV-4
func TestWorktreeRemove_KeepsTheCacheBehindALink(t *testing.T) {
	f := newFixture(t)
	g := f.git()
	before := gitT(t, f.dir, "worktree", "list")
	statusBefore := gitT(t, f.dir, "status", "--porcelain")

	wt, err := AddWorktree(context.Background(), g, f.second, t.TempDir())
	require.NoError(t, err)
	require.FileExists(t, filepath.Join(wt.Path, "F"))
	require.Equal(t, "main", gitT(t, f.dir, "branch", "--show-current"), "the user's branch is untouched")

	// A shared cache linked into the worktree, like node_modules.
	cache := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(cache, "keep.txt"), []byte("x"), 0o644))
	link := filepath.Join(wt.Path, "node_modules")
	require.NoError(t, Link(cache, link))
	wt.track(link)
	require.FileExists(t, filepath.Join(link, "keep.txt"))
	require.NoError(t, os.WriteFile(filepath.Join(wt.Path, "F"), []byte("dirty"), 0o644)) // a dirty tree goes too

	require.NoError(t, wt.Remove())
	require.NoDirExists(t, wt.Path)
	require.NoDirExists(t, wt.tmp)
	require.FileExists(t, filepath.Join(cache, "keep.txt"), "removing the worktree must not walk into the cache")
	require.Equal(t, before, gitT(t, f.dir, "worktree", "list"))
	require.Equal(t, statusBefore, gitT(t, f.dir, "status", "--porcelain"))
	require.NoError(t, wt.Remove(), "a second Remove is harmless")
}

// acceptance: JUSTDEV-4
func TestBuild_RemovesTheWorktreeOnFailureAndCancel(t *testing.T) {
	f := newFixture(t)
	before := gitT(t, f.dir, "worktree", "list")
	work := t.TempDir()

	// Failure: the fixture has no frontend/backend, so the recipe step fails
	// after the worktree was made.
	var log bytes.Buffer
	_, err := Build(context.Background(), Options{Commit: "v1.2.0", RepoDir: f.dir, Out: filepath.Join(t.TempDir(), "out"), WorkDir: work, NoFetch: true, Log: &log})
	require.ErrorContains(t, err, "read the build recipe")
	require.Equal(t, before, gitT(t, f.dir, "worktree", "list"))
	entries, _ := os.ReadDir(work)
	require.Empty(t, entries, "the temp worktree folder is deleted")

	// Ctrl+C: the context is cancelled once the worktree exists.
	ctx, cancel := context.WithCancel(context.Background())
	_, err = Build(ctx, Options{Commit: "feature", RepoDir: f.dir, Out: filepath.Join(t.TempDir(), "out"), WorkDir: work, NoFetch: true, Log: &log,
		afterWorktree: cancel})
	require.ErrorIs(t, err, context.Canceled)
	require.Equal(t, before, gitT(t, f.dir, "worktree", "list"))
	entries, _ = os.ReadDir(work)
	require.Empty(t, entries)

	// An unknown ref fails before anything is made.
	_, err = Build(context.Background(), Options{Commit: "nope", RepoDir: f.dir, WorkDir: work, NoFetch: true, Log: &log})
	require.ErrorContains(t, err, `unknown ref "nope"`)
	require.NoDirExists(t, filepath.Join(f.dir, "dist"))
}

func TestBuild_RejectsUnknownPieceAndForeignOut(t *testing.T) {
	_, err := normalizePieces([]string{"server", "docs"})
	require.ErrorContains(t, err, `--only "docs"`)
	want, err := normalizePieces([]string{"server,portable"})
	require.NoError(t, err)
	require.Equal(t, map[string]bool{"server": true, "portable": true}, want)

	out := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(out, "precious.txt"), []byte("x"), 0o644))
	require.ErrorContains(t, prepareOut(out), "refusing to overwrite")
	require.FileExists(t, filepath.Join(out, "precious.txt"))

	require.NoError(t, os.Remove(filepath.Join(out, "precious.txt")))
	require.NoError(t, os.WriteFile(filepath.Join(out, "build.json"), []byte("{}"), 0o644))
	require.NoError(t, os.WriteFile(filepath.Join(out, "old.zip"), []byte("x"), 0o644))
	require.NoError(t, prepareOut(out))
	require.NoFileExists(t, filepath.Join(out, "old.zip"), "a previous justdev output is replaced")
}

func TestLicenseAccessError_OnlyBlamesAccessForTheModule(t *testing.T) {
	const mod = "github.com/wargasipil/getresolved_license"
	denied := &StepError{Step: "go mod download", Err: errors.New("exit status 1"),
		Tail: mod + "@v1.0.0: reading https://proxy.golang.org/...: 404 Not Found"}
	require.Contains(t, licenseAccessError(mod, denied).Error(), "GOPRIVATE")
	offline := &StepError{Step: "go mod download", Err: errors.New("exit status 1"),
		Tail: "go: module lookup disabled by GOPROXY=off"}
	require.Contains(t, licenseAccessError(mod, offline).Error(), "GOPRIVATE", "go does not always name the module")

	toolchain := &StepError{Step: "go mod download", Err: errors.New("exit status 1"),
		Tail: "go: download go1.26.0 for windows/amd64: toolchain not available"}
	msg := licenseAccessError(mod, toolchain).Error()
	require.NotContains(t, msg, "GOPRIVATE", "a toolchain failure is not an access problem")
	require.Contains(t, msg, "toolchain not available")
}

func TestSiblingFrontends(t *testing.T) {
	root := writeTree(t, map[string]string{
		"frontend/package-lock.json":    "{}",
		"frontend_v2/package-lock.json": "{}",
		"frontend_v2/vite.config.ts":    "const shared = (p) => new URL(`../frontend/src/${p}`)",
		"frontend_v2/tsconfig.json":     `{"paths":{"@gen/*":["../frontend/src/gen/*"],"@x/*":["../docs/x/*"]}}`,
		"frontend/vite.config.ts":       "export default {}",
	})
	require.Equal(t, []string{"frontend"}, SiblingFrontends(root, "frontend_v2"),
		"v2 reaches into ../frontend (which has a lockfile); ../docs has none")
	require.Empty(t, SiblingFrontends(root, "frontend"))
}

func TestNodeModulesKey(t *testing.T) {
	a := NodeModulesKey([]byte("lock-a"), "v24.7.0")
	require.Equal(t, a, NodeModulesKey([]byte("lock-a"), "v24.1.0"), "same lockfile + node major = same entry")
	require.NotEqual(t, a, NodeModulesKey([]byte("lock-b"), "v24.7.0"))
	require.NotEqual(t, a, NodeModulesKey([]byte("lock-a"), "v20.1.0"))
	require.True(t, strings.HasSuffix(a, "-node24"))
}

func TestZipDirAndSums(t *testing.T) {
	src := writeTree(t, map[string]string{"a.txt": "a", "sub/b.txt": "b"})
	out := t.TempDir()
	require.NoError(t, ZipDir(src, filepath.Join(out, "x.zip"), ""))
	sums := map[string]string{}
	require.NoError(t, writeSums(out, sums))
	b, err := os.ReadFile(filepath.Join(out, "SHA256SUMS"))
	require.NoError(t, err)
	require.Contains(t, string(b), "  x.zip\n")
	require.Len(t, sums, 1)
}
