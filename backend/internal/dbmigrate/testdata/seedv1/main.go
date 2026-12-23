// Command seedv1 makes the v1.7.0 upgrade fixtures (internal/upgrade tests):
// it starts a REAL v1.7.0 binary on a fresh SQLite file or Postgres database
// (127.0.0.1, throwaway config), seeds a pharmacy or retail shop through that
// release's own API, stops it, moves the history about a year into the past
// with direct SQL, and writes the database out as a fixture: a SQLite file, or
// a pg_dump plain-SQL file.
//
// The same script makes the big shop for timing an upgrade (-size big): it is
// what U3 (the release check) reuses at a larger size. Run it from backend/:
//
//	go build -o <scratch>/justmart-v170.exe ./cmd/server   # in a `git archive v1.7.0` tree
//	go run ./internal/dbmigrate/testdata/seedv1 -exe <scratch>/justmart-v170.exe \
//	    -type pharmacy -db sqlite -out internal/dbmigrate/testdata/v1.7.0
//
// It lives under testdata so `go build ./...` and the unit suites ignore it;
// `make upgrade-fixtures` builds and vets it explicitly.
package main

import (
	"context"
	"database/sql"
	"errors"
	"flag"
	"fmt"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	_ "github.com/glebarez/go-sqlite"
	_ "github.com/jackc/pgx/v5/stdlib"
)

type options struct {
	exe, typ, db, out, work, size string
	sales                         int
	pgHost, pgUser, pgPass        string
	pgPort                        int
	pgContainer                   string
	keep                          bool
}

func main() {
	var o options
	flag.StringVar(&o.exe, "exe", "", "path to the v1.7.0 justmart binary (required)")
	flag.StringVar(&o.typ, "type", "pharmacy", "pharmacy | retail")
	flag.StringVar(&o.db, "db", "sqlite", "sqlite | postgres")
	flag.StringVar(&o.out, "out", "", "directory to write the fixture into (required)")
	flag.StringVar(&o.work, "work", "", "scratch directory (default: a temp dir)")
	flag.StringVar(&o.size, "size", "small", "small (fixture) | big (timing an upgrade; never commit)")
	flag.IntVar(&o.sales, "sales", 0, "number of sales (default: 330 small, 50000 big)")
	flag.StringVar(&o.pgHost, "pg-host", "127.0.0.1", "Postgres host")
	flag.IntVar(&o.pgPort, "pg-port", 5432, "Postgres port")
	flag.StringVar(&o.pgUser, "pg-user", "justmart", "Postgres user")
	flag.StringVar(&o.pgPass, "pg-password", "justmart", "Postgres password")
	flag.StringVar(&o.pgContainer, "pg-container", "justmart-postgres", "docker container to run pg_dump in when pg_dump is not on PATH")
	flag.BoolVar(&o.keep, "keep", false, "keep the work directory")
	flag.Parse()
	if o.exe == "" || o.out == "" {
		flag.Usage()
		os.Exit(2)
	}
	if o.sales == 0 {
		o.sales = 330
		if o.size == "big" {
			o.sales = 50000
		}
	}
	if err := run(context.Background(), o); err != nil {
		fmt.Fprintln(os.Stderr, "seedv1:", err)
		os.Exit(1)
	}
}

func run(ctx context.Context, o options) error {
	if o.typ != "pharmacy" && o.typ != "retail" {
		return fmt.Errorf("-type %q: pharmacy | retail", o.typ)
	}
	if o.work == "" {
		w, err := os.MkdirTemp("", "seedv1-*")
		if err != nil {
			return err
		}
		o.work = w
	}
	if !o.keep {
		defer os.RemoveAll(o.work)
	}
	if err := os.MkdirAll(o.work, 0o755); err != nil {
		return err
	}
	if err := os.MkdirAll(o.out, 0o755); err != nil {
		return err
	}
	port, err := freePort()
	if err != nil {
		return err
	}
	dbName := "justmart_seedv1_" + o.typ
	cfgPath := filepath.Join(o.work, "config.yaml")
	dbPath := filepath.Join(o.work, "justmart.db")
	if o.db == "postgres" {
		if err := recreatePG(ctx, o, dbName); err != nil {
			return err
		}
	}
	if err := os.WriteFile(cfgPath, []byte(configYAML(o, port, dbPath, dbName)), 0o600); err != nil {
		return err
	}

	srv, err := startServer(ctx, o, cfgPath, port)
	if err != nil {
		return err
	}
	base := fmt.Sprintf("http://127.0.0.1:%d", port)
	s := newSeeder(ctx, base, o)
	seedErr := s.run()
	srv.stop()
	if seedErr != nil {
		return seedErr
	}
	fmt.Printf("seeded %d sales (%d refunded), %d products, %d orders\n", len(s.sales), s.refunds, len(s.products), len(s.orders))

	// Backdate with the server stopped, straight on the database.
	sqlDB, err := openDB(o, dbPath, dbName)
	if err != nil {
		return err
	}
	if err := backdate(ctx, sqlDB, o.db, s); err != nil {
		sqlDB.Close()
		return fmt.Errorf("backdate: %w", err)
	}
	name := "pharmacy"
	if o.typ == "retail" {
		name = "retail"
	}
	if o.db == "sqlite" {
		dst := filepath.Join(o.out, name+".sqlite")
		_ = os.Remove(dst)
		if _, err := sqlDB.ExecContext(ctx, `VACUUM INTO ?`, dst); err != nil {
			sqlDB.Close()
			return err
		}
		sqlDB.Close()
		fmt.Println("wrote", dst)
		return nil
	}
	sqlDB.Close()
	dst := filepath.Join(o.out, name+".pg.sql")
	if err := pgDump(ctx, o, dbName, dst); err != nil {
		return err
	}
	fmt.Println("wrote", dst)
	return dropPG(ctx, o, dbName)
}

func configYAML(o options, port int, dbPath, dbName string) string {
	db := fmt.Sprintf(`database:
  driver: sqlite
  path: %q
  auto_migrate: true
`, filepath.ToSlash(dbPath))
	if o.db == "postgres" {
		db = fmt.Sprintf(`database:
  driver: postgres
  host: %s
  port: %d
  user: %s
  password: %s
  name: %s
  sslmode: disable
  auto_migrate: true
`, o.pgHost, o.pgPort, o.pgUser, o.pgPass, dbName)
	}
	return fmt.Sprintf(`cloudflare_tunnel_token: "off"
server:
  host: 127.0.0.1
  port: %d
%sauth:
  jwt_secret: seedv1-throwaway-secret-0123456789abcdef
  access_token_ttl: 1h
  refresh_token_ttl: 720h
bootstrap:
  owner_email: %s
  owner_password: %s
printer:
  enabled: false
backup:
  directory: %q
update:
  disabled: true
`, port, db, ownerEmail, password, filepath.ToSlash(filepath.Join(o.work, "backups")))
}

type server struct {
	cmd  *exec.Cmd
	done chan error
}

func startServer(ctx context.Context, o options, cfgPath string, port int) (*server, error) {
	cmd := exec.CommandContext(ctx, o.exe)
	cmd.Dir = o.work
	cmd.Env = append(scrubEnv(), "JUSTMART_CONFIG="+cfgPath, "JUSTMART_CLOUDFLARE_TUNNEL_TOKEN=off")
	logf, err := os.Create(filepath.Join(o.work, "server.log"))
	if err != nil {
		return nil, err
	}
	cmd.Stdout, cmd.Stderr = logf, logf
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	s := &server{cmd: cmd, done: make(chan error, 1)}
	go func() { s.done <- cmd.Wait(); logf.Close() }()
	url := fmt.Sprintf("http://127.0.0.1:%d/healthz", port)
	deadline := time.Now().Add(2 * time.Minute)
	for time.Now().Before(deadline) {
		select {
		case err := <-s.done:
			return nil, fmt.Errorf("v1.7.0 server exited: %v (see %s)", err, filepath.Join(o.work, "server.log"))
		default:
		}
		if resp, err := http.Get(url); err == nil {
			resp.Body.Close()
			if resp.StatusCode == 200 {
				return s, nil
			}
		}
		time.Sleep(300 * time.Millisecond)
	}
	s.stop()
	return nil, errors.New("v1.7.0 server did not answer /healthz within 2 minutes")
}

// stop kills the server (Windows has no SIGTERM for a console child); SQLite's
// WAL and Postgres both recover a killed writer, and nothing is in flight.
func (s *server) stop() {
	_ = s.cmd.Process.Kill()
	select {
	case <-s.done:
	case <-time.After(30 * time.Second):
	}
}

// scrubEnv drops every JUSTMART_* variable so nothing from the caller's shell
// points the throwaway server at a real database.
func scrubEnv() []string {
	var out []string
	for _, kv := range os.Environ() {
		if strings.HasPrefix(strings.ToUpper(kv), "JUSTMART_") {
			continue
		}
		out = append(out, kv)
	}
	return out
}

func freePort() (int, error) {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0, err
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port, nil
}

func pgDSN(o options, name string) string {
	return fmt.Sprintf("postgres://%s:%s@%s:%d/%s?sslmode=disable", o.pgUser, o.pgPass, o.pgHost, o.pgPort, name)
}

func openDB(o options, dbPath, dbName string) (*sql.DB, error) {
	if o.db == "sqlite" {
		db, err := sql.Open("sqlite", dbPath+"?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)")
		if err != nil {
			return nil, err
		}
		db.SetMaxOpenConns(1)
		return db, nil
	}
	return sql.Open("pgx", pgDSN(o, dbName))
}

func recreatePG(ctx context.Context, o options, name string) error {
	if err := dropPG(ctx, o, name); err != nil {
		return err
	}
	admin, err := sql.Open("pgx", pgDSN(o, "postgres"))
	if err != nil {
		return err
	}
	defer admin.Close()
	_, err = admin.ExecContext(ctx, `CREATE DATABASE "`+name+`"`)
	return err
}

func dropPG(ctx context.Context, o options, name string) error {
	if !strings.HasPrefix(name, "justmart_seedv1_") {
		return fmt.Errorf("refusing to drop %q", name)
	}
	admin, err := sql.Open("pgx", pgDSN(o, "postgres"))
	if err != nil {
		return err
	}
	defer admin.Close()
	_, err = admin.ExecContext(ctx, `DROP DATABASE IF EXISTS "`+name+`" WITH (FORCE)`)
	return err
}

// pgDump writes a plain-SQL dump (no owners, no grants: the test loads it as
// whatever user it has). pg_dump on PATH first, else inside the dev container.
func pgDump(ctx context.Context, o options, name, dst string) error {
	args := []string{"--no-owner", "--no-privileges", "--format=plain", "--dbname=" + name}
	var cmd *exec.Cmd
	if p, err := exec.LookPath("pg_dump"); err == nil {
		cmd = exec.CommandContext(ctx, p, append(args, "--host="+o.pgHost, fmt.Sprintf("--port=%d", o.pgPort), "--username="+o.pgUser)...)
		cmd.Env = append(os.Environ(), "PGPASSWORD="+o.pgPass)
	} else {
		cmd = exec.CommandContext(ctx, "docker", append([]string{"exec", "-e", "PGPASSWORD=" + o.pgPass, o.pgContainer, "pg_dump", "--username=" + o.pgUser}, args...)...)
	}
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer out.Close()
	var stderr strings.Builder
	cmd.Stdout, cmd.Stderr = out, &stderr
	if err := cmd.Run(); err != nil {
		return fmt.Errorf("pg_dump: %v: %s", err, stderr.String())
	}
	return nil
}
