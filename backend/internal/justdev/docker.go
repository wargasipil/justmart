package justdev

import (
	"context"
	"fmt"
	"os/exec"
	"runtime"
	"strings"
	"time"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

// Docker is the dev Postgres: the repo's docker-compose.yml service, started
// and stopped with `docker compose` from the checkout. Stop never passes -v:
// the named volume holds San's dev data.
type Docker struct {
	Repo string
	R    *Runner
	// WakeTries / WakeEvery bound the wait after restarting Docker Desktop
	// (18 x 10s, like the docker-wake script). Tests shorten them.
	WakeTries int
	WakeEvery time.Duration
}

// Answers reports whether the docker engine answers within 20s.
func (d Docker) Answers(ctx context.Context) bool {
	c, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	out, err := exec.CommandContext(c, "docker", "info", "--format", "{{.ServerVersion}}").Output()
	if err != nil {
		return false
	}
	v := strings.TrimSpace(string(out))
	return v != "" && v[0] >= '0' && v[0] <= '9'
}

// Wake is the docker-wake script in Go: when the engine does not answer (on
// this PC Resource Saver can hang the paused VM for good), restart Docker
// Desktop and wait until it does. A no-op when docker already answers.
func (d Docker) Wake(ctx context.Context) error {
	if d.Answers(ctx) {
		d.R.Logf("docker: up")
		return nil
	}
	if runtime.GOOS != "windows" {
		return fmt.Errorf("docker does not answer (start the docker engine and retry)")
	}
	d.R.Logf("docker: not answering, restarting Docker Desktop")
	_ = exec.CommandContext(ctx, "powershell", "-NoProfile", "-Command",
		"Get-Process 'Docker Desktop','com.docker.backend','com.docker.build','com.docker.dev-envs' -ErrorAction SilentlyContinue | Stop-Process -Force").Run()
	sleep(ctx, 5*time.Second)
	_ = exec.CommandContext(ctx, "wsl.exe", "--terminate", "docker-desktop").Run()
	sleep(ctx, 3*time.Second)
	_ = exec.CommandContext(ctx, "cmd.exe", "/c", "start", "", `C:\Program Files\Docker\Docker\Docker Desktop.exe`).Run()
	tries, every := d.WakeTries, d.WakeEvery
	if tries == 0 {
		tries, every = 18, 10*time.Second
	}
	for i := 1; i <= tries; i++ {
		if !sleep(ctx, every) {
			return ctx.Err()
		}
		if d.Answers(ctx) {
			d.R.Logf("docker: up after %s", time.Duration(i)*every)
			return nil
		}
	}
	return fmt.Errorf("docker still not answering after %s", time.Duration(tries)*every)
}

// Up starts the compose Postgres and waits for its healthcheck. The compose
// healthcheck gives up after ~35s, which a cluster recovering from an unclean
// stop (or holding many test schemas) can outlast: then keep waiting for the
// server itself, up to 3 minutes, before calling it failed.
func (d Docker) Up(ctx context.Context) error {
	d.R.Logf("docker: compose up (Postgres)")
	err := d.R.Run(ctx, "docker compose up", d.Repo, nil, "docker", "compose", "up", "-d", "--wait")
	if err == nil || ctx.Err() != nil {
		return err
	}
	d.R.Logf("docker: not healthy yet, waiting for Postgres to accept connections")
	deadline := time.Now().Add(3 * time.Minute)
	for time.Now().Before(deadline) {
		if pgReady(ctx) {
			d.R.Logf("docker: Postgres is up")
			return nil
		}
		if !sleep(ctx, 3*time.Second) {
			return ctx.Err()
		}
	}
	return err
}

// pgReady reports whether the compose Postgres answers a query.
func pgReady(ctx context.Context) bool {
	db, err := pgAdmin()
	if err != nil {
		return false
	}
	defer closeGorm(db)
	c, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	return db.WithContext(c).Exec("SELECT 1").Error == nil
}

// Down stops the compose service (keeps the volume) and confirms no Justmart
// container is left running. It uses its own context: it runs on the way out,
// after Ctrl+C has cancelled the command's one.
func (d Docker) Down() error {
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	d.R.Logf("docker: compose down (the volume stays)")
	if err := d.R.Run(ctx, "docker compose down", d.Repo, nil, "docker", "compose", "down"); err != nil {
		return err
	}
	left, err := d.Running(ctx)
	if err != nil {
		return err
	}
	if len(left) > 0 {
		return fmt.Errorf("still running after compose down: %s", strings.Join(left, ", "))
	}
	d.R.Logf("docker: no justmart container left")
	return nil
}

// Running lists running containers whose name mentions justmart.
func (d Docker) Running(ctx context.Context) ([]string, error) {
	out, err := d.R.Output(ctx, "docker ps", d.Repo, nil, "docker", "ps", "--filter", "name=justmart", "--format", "{{.Names}}")
	if err != nil {
		return nil, err
	}
	return strings.Fields(out), nil
}

// pgAdmin opens the compose cluster's maintenance database.
func pgAdmin() (*gorm.DB, error) {
	dsn := "host=127.0.0.1 port=5432 user=justmart password=justmart dbname=postgres sslmode=disable"
	return gorm.Open(postgres.Open(dsn), &gorm.Config{Logger: gormlogger.Default.LogMode(gormlogger.Silent)})
}

// EnsurePGDatabase creates DevPGName on the compose cluster when missing.
func EnsurePGDatabase(ctx context.Context) error {
	db, err := pgAdmin()
	if err != nil {
		return err
	}
	defer closeGorm(db)
	var n int64
	if err := db.WithContext(ctx).Raw("SELECT count(*) FROM pg_database WHERE datname = ?", DevPGName).Scan(&n).Error; err != nil {
		return err
	}
	if n > 0 {
		return nil
	}
	return db.WithContext(ctx).Exec("CREATE DATABASE " + DevPGName).Error
}

// DropPGDatabase drops DevPGName (and only it). The name is a constant on
// purpose: nothing a caller passes can make this drop another database.
func DropPGDatabase(ctx context.Context) error {
	db, err := pgAdmin()
	if err != nil {
		return err
	}
	defer closeGorm(db)
	return db.WithContext(ctx).Exec("DROP DATABASE IF EXISTS " + DevPGName + " WITH (FORCE)").Error
}

func closeGorm(db *gorm.DB) {
	if s, err := db.DB(); err == nil {
		_ = s.Close()
	}
}

// sleep waits d or until ctx ends; false when ctx ended.
func sleep(ctx context.Context, d time.Duration) bool {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-t.C:
		return true
	}
}
