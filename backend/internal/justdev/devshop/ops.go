package devshop

import (
	"context"
	"fmt"
	"os"
	"path/filepath"

	"github.com/justmart/backend/internal/justdev"
)

// PrepareDB makes the dev database reachable. On Postgres it wakes Docker and
// starts the compose service when it is not already running, creates the dev
// database when missing, and returns a stop function that runs `compose down`
// only if this call started it (a running `justdev up` keeps its Postgres).
func PrepareDB(ctx context.Context, e *justdev.DevEnv, r *justdev.Runner) (stop func() error, err error) {
	stop = func() error { return nil }
	if e.State.Driver != justdev.DriverPostgres {
		return stop, os.MkdirAll(e.DataDir(), 0o755)
	}
	d := justdev.Docker{Repo: e.Repo, R: r}
	if err := d.Wake(ctx); err != nil {
		return stop, err
	}
	running, err := d.Running(ctx)
	if err != nil {
		return stop, err
	}
	if len(running) == 0 {
		if err := d.Up(ctx); err != nil {
			_ = d.Down()
			return stop, err
		}
		stop = d.Down
	}
	if err := justdev.EnsurePGDatabase(ctx); err != nil {
		_ = stop()
		return func() error { return nil }, fmt.Errorf("create %s: %w", justdev.DevPGName, err)
	}
	return stop, nil
}

// Wipe empties the dev database: the SQLite file (+ WAL/SHM), the event broker
// files and the backups under the dev home, or the dev Postgres database
// (dropped and created again). It refuses anything GuardDevConfig refuses.
func Wipe(ctx context.Context, e *justdev.DevEnv) error {
	if err := e.Save(); err != nil {
		return err
	}
	if err := justdev.GuardDevConfig(e, e.ConfigPath()); err != nil {
		return err
	}
	// The broker's files belong to the database they were fed from: a fresh
	// database restarts the outbox ids.
	for _, dir := range []string{"events", "backups"} {
		if err := os.RemoveAll(filepath.Join(e.DataDir(), dir)); err != nil {
			return err
		}
	}
	if e.State.Driver == justdev.DriverPostgres {
		if err := justdev.DropPGDatabase(ctx); err != nil {
			return err
		}
		return justdev.EnsurePGDatabase(ctx)
	}
	for _, suffix := range []string{"", "-wal", "-shm"} {
		p := e.SQLitePath() + suffix
		if !inside(e.Home, p) {
			return fmt.Errorf("refusing to delete %s: outside %s", p, e.Home)
		}
		if err := os.Remove(p); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	return nil
}

func inside(dir, p string) bool {
	rel, err := filepath.Rel(dir, p)
	return err == nil && rel != "." && len(rel) > 0 && rel[0] != '.' && !filepath.IsAbs(rel)
}
