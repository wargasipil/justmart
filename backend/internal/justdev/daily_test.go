package justdev

import (
	"bytes"
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func newDevEnv(t *testing.T) *DevEnv {
	t.Helper()
	e, err := OpenDevEnv(t.TempDir(), filepath.Join(t.TempDir(), "dev"))
	if err != nil {
		t.Fatal(err)
	}
	return e
}

// acceptance: JUSTDEV-5
func TestOpenDevEnv_RefusesTheCheckoutAsHome(t *testing.T) {
	repo := t.TempDir()
	if _, err := OpenDevEnv(repo, repo); err == nil {
		t.Fatal("the checkout itself was accepted as the dev home")
	}
}

func TestOpenDevEnv_RemembersState(t *testing.T) {
	e := newDevEnv(t)
	e.State.Driver, e.State.Type, e.State.APIPort = DriverPostgres, TypeRetail, 9123
	if err := e.Save(); err != nil {
		t.Fatal(err)
	}
	again, err := OpenDevEnv(e.Repo, e.Home)
	if err != nil {
		t.Fatal(err)
	}
	if again.State != e.State {
		t.Fatalf("state %+v, want %+v", again.State, e.State)
	}
}

func TestRenderDevConfig(t *testing.T) {
	e := newDevEnv(t)
	sqlite := RenderDevConfig(e)
	for _, want := range []string{DevMarker, "host: 127.0.0.1", "driver: sqlite", `cloudflare_tunnel_token: ""`, "disabled: true", "auto_migrate: true"} {
		if !strings.Contains(sqlite, want) {
			t.Errorf("sqlite config lacks %q:\n%s", want, sqlite)
		}
	}
	if strings.Contains(sqlite, "business:") {
		t.Error("business.type written before a type was chosen")
	}
	e.State.Driver, e.State.Type = DriverPostgres, TypePharmacy
	pg := RenderDevConfig(e)
	for _, want := range []string{"driver: postgres", "name: " + DevPGName, "business:\n  type: pharmacy"} {
		if !strings.Contains(pg, want) {
			t.Errorf("postgres config lacks %q:\n%s", want, pg)
		}
	}
	if strings.Contains(pg, "name: justmart\n") {
		t.Error("the dev config points at San's justmart database")
	}
}

// acceptance: JUSTDEV-5
func TestGuardDevConfig(t *testing.T) {
	e := newDevEnv(t)
	if err := e.Save(); err != nil {
		t.Fatal(err)
	}
	if err := GuardDevConfig(e, e.ConfigPath()); err != nil {
		t.Fatalf("the generated dev config was refused: %v", err)
	}
	write := func(name, body string) string {
		p := filepath.Join(e.Home, name)
		if err := os.WriteFile(p, []byte(body), 0o600); err != nil {
			t.Fatal(err)
		}
		return p
	}
	other := write("other.yaml", RenderDevConfig(e))
	if err := GuardDevConfig(e, other); err == nil {
		t.Error("a config other than <home>/config.yaml was accepted")
	}
	cases := map[string]string{
		"no marker":        strings.Replace(RenderDevConfig(e), DevMarker+"\n", "", 1),
		"san's pg db":      strings.Replace(pgConfig(e), "name: "+DevPGName, "name: justmart", 1),
		"sqlite elsewhere": strings.Replace(RenderDevConfig(e), filepath.ToSlash(e.SQLitePath()), "D:/tmp/justmart.db", 1),
	}
	for name, body := range cases {
		write("config.yaml", body)
		if err := GuardDevConfig(e, e.ConfigPath()); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func pgConfig(e *DevEnv) string {
	c := *e
	c.State.Driver = DriverPostgres
	return RenderDevConfig(&c)
}

// acceptance: JUSTDEV-6
func TestScrubEnv(t *testing.T) {
	got := ScrubEnv([]string{"PATH=x", "JUSTMART_DB_HOST=prod", "justmart_db_name=other", "JUSTMART_CONFIG=../config.yaml"}, "/dev/config.yaml")
	joined := strings.Join(got, "\n")
	for _, bad := range []string{"JUSTMART_DB_HOST", "justmart_db_name", "../config.yaml"} {
		if strings.Contains(joined, bad) {
			t.Errorf("%s survived: %v", bad, got)
		}
	}
	for _, want := range []string{"PATH=x", "JUSTMART_CONFIG=/dev/config.yaml", "JUSTMART_CLOUDFLARE_TUNNEL_TOKEN=off", "JUSTMART_UPDATE_DISABLED=true"} {
		if !strings.Contains(joined, want) {
			t.Errorf("missing %s: %v", want, got)
		}
	}
}

func TestValidTypeAndDriver(t *testing.T) {
	for in, want := range map[string]string{
		"pharmacy": TypePharmacy, "Apotek": TypePharmacy, "retail": TypeRetail, "toko": TypeRetail,
		"restaurant": TypeRestaurant, "Resto": TypeRestaurant,
	} {
		if got, err := ValidType(in); err != nil || got != want {
			t.Errorf("ValidType(%q) = %q, %v", in, got, err)
		}
	}
	if _, err := ValidType("bakery"); err == nil {
		t.Error("an unknown business type was accepted")
	}
	for in, want := range map[string]string{"pg": DriverPostgres, "postgres": DriverPostgres, "sqlite": DriverSQLite} {
		if got, err := ValidDriver(in); err != nil || got != want {
			t.Errorf("ValidDriver(%q) = %q, %v", in, got, err)
		}
	}
}

func TestPrefixWriter(t *testing.T) {
	var out bytes.Buffer
	var mu sync.Mutex
	w := &PrefixWriter{Prefix: "api", Out: &out, Lock: &mu}
	_, _ = w.Write([]byte("one\r\ntw"))
	_, _ = w.Write([]byte("o\nthree"))
	w.Flush()
	if got, want := out.String(), "[api] one\n[api] two\n[api] three\n"; got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}

// acceptance: JUSTDEV-8
func TestRunSteps_RunsEveryStepAndSummarises(t *testing.T) {
	var out bytes.Buffer
	ran := []string{}
	step := func(name string, err error) Step {
		return Step{Name: name, Run: func(context.Context) error { ran = append(ran, name); return err }}
	}
	skipped := Step{Name: "lint", Run: func(context.Context) error { t.Error("a skipped step ran"); return nil },
		Skip: func() string { return "no lint script" }}
	res, err := RunSteps(context.Background(), &out, []Step{step("a", nil), step("b", errors.New("boom\nmore")), skipped, step("c", nil)})
	if err == nil || !strings.Contains(err.Error(), "1 of 4") {
		t.Fatalf("err = %v", err)
	}
	if strings.Join(ran, ",") != "a,b,c" {
		t.Fatalf("ran %v: a failure must not stop the next step", ran)
	}
	if res[1].Status != "FAIL" || res[1].Note != "boom" || res[2].Status != "skipped" {
		t.Fatalf("results %+v", res)
	}
	if !strings.Contains(out.String(), "step") || !strings.Contains(out.String(), "no lint script") {
		t.Fatalf("no summary table:\n%s", out.String())
	}
}

type fakeDocker struct {
	calls   []string
	upErr   error
	wakeErr error
}

func (f *fakeDocker) Wake(context.Context) error { f.calls = append(f.calls, "wake"); return f.wakeErr }
func (f *fakeDocker) Up(context.Context) error   { f.calls = append(f.calls, "up"); return f.upErr }
func (f *fakeDocker) Down() error                { f.calls = append(f.calls, "down"); return nil }

// acceptance: JUSTDEV-7
func TestGates_PostgresIsAlwaysStopped(t *testing.T) {
	for name, tc := range map[string]struct {
		upErr, testErr error
		want           string
	}{
		"pass":          {nil, nil, "wake,up,make test-unit-postgres,down"},
		"tests fail":    {nil, errors.New("FAIL"), "wake,up,make test-unit-postgres,down"},
		"compose fails": {errors.New("no"), nil, "wake,up,down"},
	} {
		t.Run(name, func(t *testing.T) {
			d := &fakeDocker{upErr: tc.upErr}
			g := &Gates{Repo: t.TempDir(), R: &Runner{}, Docker: d,
				Exec: func(_ context.Context, step, _ string, _ []string, _ string, _ ...string) error {
					d.calls = append(d.calls, step)
					return tc.testErr
				}}
			steps, err := g.TestPlan("pg")
			if err != nil {
				t.Fatal(err)
			}
			_, _ = RunSteps(context.Background(), &bytes.Buffer{}, steps)
			if got := strings.Join(d.calls, ","); got != tc.want {
				t.Fatalf("calls %s, want %s", got, tc.want)
			}
		})
	}
}

// acceptance: JUSTDEV-8
func TestGates_Plans(t *testing.T) {
	repo := t.TempDir()
	if err := os.MkdirAll(filepath.Join(repo, "frontend_v2", "node_modules"), 0o755); err != nil {
		t.Fatal(err)
	}
	pkg := `{"scripts":{"typecheck":"tsc -b","test":"vitest --run","build":"vite build"}}`
	if err := os.WriteFile(filepath.Join(repo, "frontend_v2", "package.json"), []byte(pkg), 0o644); err != nil {
		t.Fatal(err)
	}
	var ran []string
	g := &Gates{Repo: repo, R: &Runner{}, Docker: &fakeDocker{}, AcceptanceArgs: []string{"--only", "POS-1,POS-2"},
		Exec: func(_ context.Context, step, _ string, _ []string, name string, args ...string) error {
			ran = append(ran, name+" "+strings.Join(args, " "))
			return nil
		}}
	if _, err := g.TestPlan("nope"); err == nil {
		t.Error("an unknown suite was accepted")
	}
	all, _ := g.TestPlan("all")
	if len(all) != 3 || all[0].Name != "go unit (sqlite)" || all[1].Name != "go unit (postgres)" || all[2].Name != "go browser e2e" {
		t.Fatalf("all = %v", names(all))
	}
	res, err := RunSteps(context.Background(), &bytes.Buffer{}, g.CheckPlan(false))
	if err != nil {
		t.Fatal(err)
	}
	statuses := map[string]string{}
	for _, r := range res {
		statuses[r.Name] = r.Status
	}
	if statuses["frontend_v2 lint"] != "skipped" || statuses["frontend_v2 typecheck"] != "ok" {
		t.Fatalf("statuses %v", statuses)
	}
	want := []string{"go build ./...", "go vet ./...", "make test-unit", "npm run typecheck", "npm run test", "npm run build", "make acceptance ARGS=--only POS-1,POS-2"}
	if strings.Join(ran, "|") != strings.Join(want, "|") {
		t.Fatalf("ran\n%v\nwant\n%v", ran, want)
	}
	res, _ = RunSteps(context.Background(), &bytes.Buffer{}, g.CheckPlan(true))
	if res[len(res)-1].Status != "skipped" {
		t.Fatal("--skip-acceptance still ran acceptance")
	}
}

func names(s []Step) []string {
	var n []string
	for _, x := range s {
		n = append(n, x.Name)
	}
	return n
}

// acceptance: JUSTDEV-11
func TestSPAStale(t *testing.T) {
	app := t.TempDir()
	src := filepath.Join(app, "src", "main.tsx")
	_ = os.MkdirAll(filepath.Dir(src), 0o755)
	_ = os.WriteFile(src, []byte("x"), 0o644)
	if stale, _ := SPAStale(app); !stale {
		t.Fatal("no build, not stale")
	}
	idx := filepath.Join(app, "dist", "index.html")
	_ = os.MkdirAll(filepath.Dir(idx), 0o755)
	_ = os.WriteFile(idx, []byte("x"), 0o644)
	old := time.Now().Add(-time.Hour)
	_ = os.Chtimes(src, old, old)
	if stale, why := SPAStale(app); stale {
		t.Fatalf("fresh build called stale: %s", why)
	}
	_ = os.Chtimes(src, time.Now().Add(time.Hour), time.Now().Add(time.Hour))
	if stale, _ := SPAStale(app); !stale {
		t.Fatal("source newer than the build, not stale")
	}
	// A story or a unit test is not part of the bundle.
	_ = os.Chtimes(src, old, old)
	story := filepath.Join(app, "src", "x.stories.tsx")
	_ = os.WriteFile(story, []byte("x"), 0o644)
	_ = os.Chtimes(story, time.Now().Add(time.Hour), time.Now().Add(time.Hour))
	if stale, _ := SPAStale(app); stale {
		t.Fatal("a newer story made the build stale")
	}
}

func TestDiffHashes(t *testing.T) {
	a, m, d := DiffHashes(map[string]string{"x": "1", "y": "1", "gone": "1"}, map[string]string{"x": "1", "y": "2", "new": "1"})
	if strings.Join(a, ",") != "new" || strings.Join(m, ",") != "y" || strings.Join(d, ",") != "gone" {
		t.Fatalf("added %v modified %v removed %v", a, m, d)
	}
}

// The autocrlf rule: a generated file whose diff is only line endings goes
// back to HEAD; a real change stays and is reported.
// acceptance: JUSTDEV-9
func TestRevertEOLOnly(t *testing.T) {
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git not on PATH")
	}
	repo := t.TempDir()
	git := func(args ...string) {
		t.Helper()
		c := exec.Command("git", append([]string{"-c", "core.autocrlf=false", "-c", "user.email=t@t", "-c", "user.name=t"}, args...)...)
		c.Dir = repo
		if out, err := c.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v %s", args, err, out)
		}
	}
	git("init", "-q")
	git("config", "core.autocrlf", "false")
	gen := filepath.Join(repo, "backend", "gen")
	_ = os.MkdirAll(gen, 0o755)
	_ = os.WriteFile(filepath.Join(gen, "eol.go"), []byte("a\nb\n"), 0o644)
	_ = os.WriteFile(filepath.Join(gen, "real.go"), []byte("a\nb\n"), 0o644)
	git("add", ".")
	git("commit", "-qm", "init")

	before, err := hashTrees(repo, GenDirs)
	if err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(filepath.Join(gen, "eol.go"), []byte("a\r\nb\r\n"), 0o644)
	_ = os.WriteFile(filepath.Join(gen, "real.go"), []byte("a\nc\n"), 0o644)
	reverted, err := revertEOLOnly(context.Background(), &Runner{}, repo, GenDirs)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(reverted, ",") != "backend/gen/eol.go" {
		t.Fatalf("reverted %v", reverted)
	}
	if b, _ := os.ReadFile(filepath.Join(gen, "eol.go")); string(b) != "a\nb\n" {
		t.Fatalf("eol.go = %q", b)
	}
	after, _ := hashTrees(repo, GenDirs)
	_, mod, _ := DiffHashes(before, after)
	if strings.Join(mod, ",") != "backend/gen/real.go" {
		t.Fatalf("modified %v", mod)
	}
}
