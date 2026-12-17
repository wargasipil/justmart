package justdev

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// A Step is one gate of `justdev test` / `justdev check`.
type Step struct {
	Name string
	Run  func(ctx context.Context) error
	// Skip, when it returns a reason, marks the step skipped instead of run.
	Skip func() string
}

// StepResult is one row of the summary table.
type StepResult struct {
	Name     string
	Status   string // ok | FAIL | skipped
	Duration time.Duration
	Note     string
}

// RunSteps runs every step in order (a failure does not stop the next one, so
// one run shows everything that is red), then prints a summary table. The
// error is non-nil when any step failed. Ctrl+C stops at the current step.
func RunSteps(ctx context.Context, out io.Writer, steps []Step) ([]StepResult, error) {
	var results []StepResult
	failed := 0
	for _, s := range steps {
		if ctx.Err() != nil {
			results = append(results, StepResult{Name: s.Name, Status: "skipped", Note: "interrupted"})
			continue
		}
		if s.Skip != nil {
			if why := s.Skip(); why != "" {
				fmt.Fprintf(out, "\n=== %s: skipped (%s)\n", s.Name, why)
				results = append(results, StepResult{Name: s.Name, Status: "skipped", Note: why})
				continue
			}
		}
		fmt.Fprintf(out, "\n=== %s\n", s.Name)
		start := time.Now()
		err := s.Run(ctx)
		res := StepResult{Name: s.Name, Status: "ok", Duration: time.Since(start).Round(time.Second)}
		if err != nil {
			failed++
			res.Status = "FAIL"
			res.Note = firstLine(err.Error())
			fmt.Fprintf(out, "--- %s FAILED: %v\n", s.Name, err)
		}
		results = append(results, res)
	}
	fmt.Fprint(out, SummaryTable(results))
	if failed > 0 {
		return results, fmt.Errorf("%d of %d steps failed", failed, len(steps))
	}
	if ctx.Err() != nil {
		return results, ctx.Err()
	}
	return results, nil
}

// SummaryTable renders the results as a plain-text table.
func SummaryTable(results []StepResult) string {
	w := len("step")
	for _, r := range results {
		if len(r.Name) > w {
			w = len(r.Name)
		}
	}
	var b strings.Builder
	fmt.Fprintf(&b, "\n%-*s  %-7s  %8s  %s\n", w, "step", "status", "time", "note")
	fmt.Fprintf(&b, "%s  %s  %s  %s\n", strings.Repeat("-", w), strings.Repeat("-", 7), strings.Repeat("-", 8), strings.Repeat("-", 4))
	for _, r := range results {
		d := ""
		if r.Status != "skipped" {
			d = r.Duration.String()
		}
		fmt.Fprintf(&b, "%-*s  %-7s  %8s  %s\n", w, r.Name, r.Status, d, r.Note)
	}
	return b.String()
}

func firstLine(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		s = s[:i]
	}
	if len(s) > 120 {
		s = s[:117] + "..."
	}
	return s
}

// Gates builds the steps of `justdev test` and `justdev check`. Its command
// runner is a field so the plan is unit-tested without running anything.
type Gates struct {
	Repo string
	R    *Runner
	// Exec runs one command (dir, env, name, args) with its output streamed;
	// nil = R.Run with live output.
	Exec func(ctx context.Context, step, dir string, env []string, name string, args ...string) error
	// Docker drives the compose Postgres for the pg steps.
	Docker interface {
		Wake(ctx context.Context) error
		Up(ctx context.Context) error
		Down() error
	}
	// AcceptanceArgs are passed to `make acceptance` (e.g. --only POS).
	AcceptanceArgs []string
}

func (g *Gates) exec(ctx context.Context, step, dir string, env []string, name string, args ...string) error {
	if g.Exec != nil {
		return g.Exec(ctx, step, dir, env, name, args...)
	}
	r := *g.R
	r.Verbose = true // a gate's output is the point
	return r.Run(ctx, step, dir, env, name, args...)
}

func (g *Gates) backend() string  { return filepath.Join(g.Repo, "backend") }
func (g *Gates) frontend() string { return filepath.Join(g.Repo, "frontend_v2") }

// make runs a Makefile target from the repo root: the package lists live there
// once (shared with CI and the acceptance runner), justdev does not copy them.
func (g *Gates) make(ctx context.Context, target string, extra ...string) error {
	return g.exec(ctx, "make "+target, g.Repo, nil, "make", append([]string{target}, extra...)...)
}

// WithPostgres wakes Docker, starts the compose Postgres, runs fn and ALWAYS
// stops the compose service again (San's rule: a forgotten container keeps
// Resource Saver from ever pausing), confirming no justmart container is left.
func (g *Gates) WithPostgres(ctx context.Context, fn func(ctx context.Context) error) (err error) {
	if err := g.Docker.Wake(ctx); err != nil {
		return err
	}
	defer func() {
		if derr := g.Docker.Down(); derr != nil {
			err = errors.Join(err, fmt.Errorf("compose down: %w", derr))
		}
	}()
	if err := g.Docker.Up(ctx); err != nil {
		return err
	}
	return fn(ctx)
}

// UnitStep is `make test-unit` (migration guards + the Go unit packages on SQLite).
func (g *Gates) UnitStep() Step {
	return Step{Name: "go unit (sqlite)", Run: func(ctx context.Context) error { return g.make(ctx, "test-unit") }}
}

// PGStep is `make test-unit-postgres` inside WithPostgres.
func (g *Gates) PGStep() Step {
	return Step{Name: "go unit (postgres)", Run: func(ctx context.Context) error {
		return g.WithPostgres(ctx, func(ctx context.Context) error { return g.make(ctx, "test-unit-postgres") })
	}}
}

// E2EStep runs the Go browser acceptance tests (san_e2e), rebuilding a stale
// SPA build first (the harness refuses one older than its source).
func (g *Gates) E2EStep() Step {
	return Step{Name: "go browser e2e", Run: func(ctx context.Context) error {
		for _, app := range []string{"frontend", "frontend_v2"} {
			extra := []string(nil)
			if app == "frontend_v2" {
				extra = []string{filepath.Join(g.Repo, "frontend", "src", "gen"), filepath.Join(g.Repo, "frontend", "src", "locales")}
			}
			stale, why := SPAStale(filepath.Join(g.Repo, app), extra...)
			if !stale {
				continue
			}
			g.R.Logf("%s/dist is stale (%s): vite build", app, why)
			if err := g.exec(ctx, app+" vite build", filepath.Join(g.Repo, app), nil,
				"node", filepath.Join("node_modules", "vite", "bin", "vite.js"), "build"); err != nil {
				return err
			}
		}
		return g.exec(ctx, "go test ./e2e/browser", g.backend(), nil, "go", "test", "./e2e/browser", "-count=1")
	}}
}

// AcceptanceStep is `make acceptance` (rewrites the rows of docs/acceptances).
func (g *Gates) AcceptanceStep() Step {
	return Step{Name: "acceptance", Run: func(ctx context.Context) error {
		var extra []string
		if len(g.AcceptanceArgs) > 0 {
			extra = []string{"ARGS=" + strings.Join(g.AcceptanceArgs, " ")}
		}
		return g.make(ctx, "acceptance", extra...)
	}}
}

// TestPlan is `justdev test <suite>`.
func (g *Gates) TestPlan(suite string) ([]Step, error) {
	switch suite {
	case "unit":
		return []Step{g.UnitStep()}, nil
	case "pg", "postgres":
		return []Step{g.PGStep()}, nil
	case "e2e":
		return []Step{g.E2EStep()}, nil
	case "acceptance":
		return []Step{g.AcceptanceStep()}, nil
	case "all":
		// acceptance is its own command: it rewrites docs/acceptances, and
		// already re-runs the unit and e2e suites inside.
		return []Step{g.UnitStep(), g.PGStep(), g.E2EStep()}, nil
	}
	return nil, fmt.Errorf("unknown suite %q (unit|pg|e2e|acceptance|all)", suite)
}

// CheckPlan is `justdev check`: everything a card must pass, in order.
func (g *Gates) CheckPlan(skipAcceptance bool) []Step {
	npm := func(name, script string) Step {
		return Step{Name: name, Run: func(ctx context.Context) error {
			return g.exec(ctx, name, g.frontend(), nil, "npm", "run", script)
		}, Skip: func() string {
			if !npmScript(g.frontend(), script) {
				return "frontend_v2 has no `" + script + "` script yet"
			}
			if _, err := os.Stat(filepath.Join(g.frontend(), "node_modules")); err != nil {
				return "frontend_v2 has no node_modules (npm ci)"
			}
			return ""
		}}
	}
	steps := []Step{
		{Name: "go build", Run: func(ctx context.Context) error {
			return g.exec(ctx, "go build", g.backend(), nil, "go", "build", "./...")
		}},
		{Name: "go vet", Run: func(ctx context.Context) error {
			return g.exec(ctx, "go vet", g.backend(), nil, "go", "vet", "./...")
		}},
		g.UnitStep(),
		npm("frontend_v2 typecheck", "typecheck"),
		npm("frontend_v2 lint", "lint"),
		npm("frontend_v2 unit", "test"),
		npm("frontend_v2 build", "build"),
	}
	acc := g.AcceptanceStep()
	if skipAcceptance {
		acc.Skip = func() string { return "--skip-acceptance" }
	}
	return append(steps, acc)
}

// npmScript reports whether dir/package.json defines script.
func npmScript(dir, script string) bool {
	b, err := os.ReadFile(filepath.Join(dir, "package.json"))
	if err != nil {
		return false
	}
	var pkg struct {
		Scripts map[string]string `json:"scripts"`
	}
	if json.Unmarshal(b, &pkg) != nil {
		return false
	}
	_, ok := pkg.Scripts[script]
	return ok
}

// SPAStale reports whether app/dist is missing or older than its source (the
// same files the browser harness checks: src/, public/, index.html, the
// vite/ts/package config, plus extra source dirs the bundle compiles).
func SPAStale(app string, extra ...string) (bool, string) {
	built, err := os.Stat(filepath.Join(app, "dist", "index.html"))
	if err != nil {
		return true, "no build"
	}
	newest, newestPath := time.Time{}, ""
	consider := func(p string, t time.Time) {
		if t.After(newest) {
			newest, newestPath = t, p
		}
	}
	for _, name := range []string{"index.html", "vite.config.ts", "package.json", "package-lock.json", "tsconfig.json"} {
		if info, err := os.Stat(filepath.Join(app, name)); err == nil {
			consider(name, info.ModTime())
		}
	}
	for _, dir := range append([]string{filepath.Join(app, "src"), filepath.Join(app, "public")}, extra...) {
		_ = filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			if n := d.Name(); strings.Contains(n, ".stories.") || strings.Contains(n, ".test.") {
				return nil
			}
			if info, err := d.Info(); err == nil {
				consider(p, info.ModTime())
			}
			return nil
		})
	}
	if newest.After(built.ModTime()) {
		return true, "newer source " + filepath.Base(newestPath)
	}
	return false, ""
}
