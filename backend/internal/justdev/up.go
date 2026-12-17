package justdev

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"time"
)

// UpOptions configures `justdev up`.
type UpOptions struct {
	Env      *DevEnv
	SQLite   bool // skip Docker: the dev shop runs on its SQLite file
	WebPort  int  // frontend_v2 vite port (default DefaultWebPort)
	NoWeb    bool // backend only
	R        *Runner
	OnReady  func(apiURL, webURL string) // called once both answer (tests)
	Download bool                        // allow `npm ci` when node_modules is missing
}

// Up runs the dev stack until ctx ends (Ctrl+C) or one of its processes exits:
// Postgres (docker compose, unless SQLite), the backend on the dev config, and
// the frontend_v2 Vite dev server, all on 127.0.0.1 with prefixed logs. On the
// way out every process is stopped and, on Postgres, `docker compose down` runs
// (never -v) and is confirmed to leave no justmart container.
func Up(ctx context.Context, o UpOptions) (err error) {
	e, r := o.Env, o.R
	if o.SQLite {
		e.State.Driver = DriverSQLite
	} else {
		e.State.Driver = DriverPostgres
	}
	webPort := o.WebPort
	if webPort == 0 {
		webPort = DefaultWebPort
	}
	if err := portFree(e.State.APIPort); err != nil {
		return fmt.Errorf("API port: %w", err)
	}
	if !o.NoWeb {
		if err := portFree(webPort); err != nil {
			return fmt.Errorf("web port: %w (pass --web-port)", err)
		}
	}
	if err := e.Save(); err != nil {
		return err
	}

	if e.State.Driver == DriverPostgres {
		d := Docker{Repo: e.Repo, R: r}
		if err := d.Wake(ctx); err != nil {
			return err
		}
		// Registered before Up so a failed/cancelled `compose up` still stops
		// whatever it managed to start.
		defer func() {
			if derr := d.Down(); derr != nil {
				err = errors.Join(err, fmt.Errorf("compose down: %w", derr))
			}
		}()
		if err := d.Up(ctx); err != nil {
			return err
		}
		if err := EnsurePGDatabase(ctx); err != nil {
			return fmt.Errorf("create the dev database %s: %w", DevPGName, err)
		}
	}

	// Build the server once (its compile errors read as such, not as a crash),
	// then run the binary.
	bin := filepath.Join(e.Home, "bin", "justmart-dev"+exeSuffix())
	r.Logf("api: building the server -> %s", bin)
	if err := r.Run(ctx, "go build ./cmd/server", filepath.Join(e.Repo, "backend"), nil,
		"go", "build", "-o", bin, "./cmd/server"); err != nil {
		return err
	}

	env := ScrubEnv(os.Environ(), e.ConfigPath())
	var lock sync.Mutex
	api := &Proc{Name: "api", Dir: e.Home, Env: env, Cmd: bin}
	procs := []*Proc{api}
	defer func() {
		for i := len(procs) - 1; i >= 0; i-- {
			procs[i].Stop()
		}
	}()
	if err := api.Start(ctx, Stdout, &lock); err != nil {
		return err
	}
	if err := waitHTTP(ctx, e.APIURL()+"/healthz", 2*time.Minute, api); err != nil {
		return fmt.Errorf("api did not come up: %w", err)
	}

	webURL := ""
	if !o.NoWeb {
		v2 := filepath.Join(e.Repo, "frontend_v2")
		if err := ensureNodeModules(ctx, r, v2, o.Download); err != nil {
			return err
		}
		// frontend_v2 compiles ../frontend/src/gen, whose bare imports resolve
		// from ../frontend/node_modules on a fresh checkout.
		if err := ensureNodeModules(ctx, r, filepath.Join(e.Repo, "frontend"), o.Download); err != nil {
			return err
		}
		webEnv := append(append([]string{}, env...), "JUSTMART_API="+e.APIURL())
		web := &Proc{Name: "web", Dir: v2, Env: webEnv, Cmd: "node",
			Args: []string{filepath.Join("node_modules", "vite", "bin", "vite.js"),
				"--host", "127.0.0.1", "--port", fmt.Sprint(webPort), "--strictPort"}}
		procs = append(procs, web)
		if err := web.Start(ctx, Stdout, &lock); err != nil {
			return err
		}
		webURL = fmt.Sprintf("http://127.0.0.1:%d", webPort)
		if err := waitHTTP(ctx, webURL+"/", time.Minute, web); err != nil {
			return fmt.Errorf("web did not come up: %w", err)
		}
	}

	lock.Lock()
	fmt.Fprintf(Stdout, "\njustdev up (%s, %s)\n  api  %s\n", e.State.Driver, e.Home, e.APIURL())
	if webURL != "" {
		fmt.Fprintf(Stdout, "  web  %s   <- open this one\n", webURL)
	}
	fmt.Fprintf(Stdout, "  owner %s / %s   (seeded users: justdev seed prints them)\n  Ctrl+C stops everything.\n\n", DevOwnerEmail, DevPassword)
	lock.Unlock()
	if o.OnReady != nil {
		o.OnReady(e.APIURL(), webURL)
	}

	// Run until Ctrl+C or a process exits on its own.
	cases := make(chan *Proc, len(procs))
	for _, p := range procs {
		go func(p *Proc) {
			select {
			case <-p.Done():
				cases <- p
			case <-ctx.Done():
			}
		}(p)
	}
	select {
	case <-ctx.Done():
		r.Logf("\njustdev: stopping")
		return nil
	case p := <-cases:
		return fmt.Errorf("%s exited (%v): stopping the rest", p.Name, p.Err())
	}
}

func exeSuffix() string {
	if runtime.GOOS == "windows" {
		return ".exe"
	}
	return ""
}

// portFree checks 127.0.0.1:port can be bound (justdev never kills whoever
// holds it: that may be San's own server).
func portFree(port int) error {
	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		return fmt.Errorf("127.0.0.1:%d is in use", port)
	}
	return ln.Close()
}

// waitHTTP polls url until it answers 2xx/3xx, the process exits, or the time
// is up.
func waitHTTP(ctx context.Context, url string, limit time.Duration, p *Proc) error {
	deadline := time.Now().Add(limit)
	client := &http.Client{Timeout: 3 * time.Second}
	for time.Now().Before(deadline) {
		if p != nil {
			select {
			case <-p.Done():
				return fmt.Errorf("%s exited: %v", p.Name, p.Err())
			default:
			}
		}
		req, _ := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
		if res, err := client.Do(req); err == nil {
			res.Body.Close()
			if res.StatusCode < 400 {
				return nil
			}
		}
		if !sleep(ctx, 500*time.Millisecond) {
			return ctx.Err()
		}
	}
	return fmt.Errorf("%s did not answer within %s", url, limit)
}

// ensureNodeModules installs dir's dependencies (npm ci) when missing.
func ensureNodeModules(ctx context.Context, r *Runner, dir string, allow bool) error {
	if _, err := os.Stat(filepath.Join(dir, "node_modules")); err == nil {
		return nil
	}
	if !allow {
		return fmt.Errorf("%s has no node_modules: run `npm ci` there (or pass --install)", dir)
	}
	r.Logf("npm ci in %s", dir)
	return r.Run(ctx, "npm ci", dir, nil, "npm", "ci")
}
