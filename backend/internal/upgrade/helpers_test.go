package upgrade_test

import (
	"bufio"
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"testing/fstest"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	backupv1 "github.com/justmart/backend/gen/backup_iface/v1"
	userv1 "github.com/justmart/backend/gen/user_iface/v1"
	"github.com/justmart/backend/gen/user_iface/v1/userifacev1connect"
	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/db"
	"github.com/justmart/backend/internal/dbmigrate"
	"github.com/justmart/backend/internal/server"
	"github.com/justmart/backend/internal/service/backup"
	"github.com/justmart/backend/internal/service/servicetest"
	"github.com/justmart/backend/migrations"
)

// The v1.7.0 fixtures: databases made by the v1.7.0 release itself (the
// last release before the 00066..00083 jump), seeded over its own API by
// internal/dbmigrate/testdata/seedv1 and moved about a year into the past.
const (
	fixtureDir      = "../dbmigrate/testdata/v1.7.0"
	fixturePassword = "v170-pass"
	fixtureOwner    = "owner@v170.local"
	fromSchema      = 65
)

// fixtureUsers is every seeded login (one per role; the retail shop's
// apoteker is the leftover of its pharmacy days).
var fixtureUsers = []string{fixtureOwner, "admin@v170.local", "kasir@v170.local", "kasir2@v170.local", "apoteker@v170.local"}

// shop is a v1.7.0 fixture copied into a throwaway database, with the config
// a v2 boot reads (business.type deliberately absent: the boot must take it
// from the stored setting and write it into this file).
type shop struct {
	cfg     *config.Config
	cfgPath string
	dir     string
	driver  string
}

func isPG() bool { return os.Getenv("JUSTMART_TEST_DB_DRIVER") == "postgres" }

func newShop(t *testing.T, typ string) *shop {
	t.Helper()
	dir := t.TempDir()
	cfg := servicetest.NewConfig(t)
	cfg.Backup.Directory = filepath.Join(dir, "backups")
	cfg.Events.Dir = filepath.Join(dir, "events")
	s := &shop{cfg: cfg, dir: dir, driver: cfg.Database.DriverName()}
	if s.driver == "sqlite" {
		cfg.Database.Path = filepath.Join(dir, "justmart.db")
		copyFile(t, filepath.Join(fixtureDir, typ+".sqlite"), cfg.Database.Path)
	} else {
		loadPGFixture(t, cfg, filepath.Join(fixtureDir, typ+".pg.sql"))
	}
	s.cfgPath = filepath.Join(dir, "config.yaml")
	require.NoError(t, os.WriteFile(s.cfgPath, []byte(s.yaml()), 0o600))
	return s
}

func (s *shop) yaml() string {
	q := func(p string) string { return fmt.Sprintf("%q", filepath.ToSlash(p)) }
	d := s.cfg.Database
	dbBlock := "  driver: sqlite\n  path: " + q(d.Path) + "\n"
	if s.driver != "sqlite" {
		dbBlock = fmt.Sprintf("  driver: postgres\n  host: %s\n  port: %d\n  user: %s\n  password: %s\n  name: %s\n  sslmode: %s\n",
			d.Host, d.Port, d.User, d.Password, d.Name, d.SSLMode)
	}
	return "# Written by internal/upgrade tests: a throwaway copy of a v1.7.0 fixture.\n" +
		"cloudflare_tunnel_token: \"off\"\n" +
		"server:\n  host: 127.0.0.1\n  port: 0\n" +
		"database:\n" + dbBlock + "  auto_migrate: true\n" +
		"auth:\n  jwt_secret: upgrade-test-secret-0123456789abcdef\n  access_token_ttl: 1h\n  refresh_token_ttl: 720h\n" +
		"bootstrap:\n  owner_email: " + fixtureOwner + "\n  owner_password: " + fixturePassword + "\n" +
		"printer:\n  enabled: false\n" +
		"backup:\n  directory: " + q(s.cfg.Backup.Directory) + "\n" +
		"events:\n  dir: " + q(s.cfg.Events.Dir) + "\n" +
		"update:\n  disabled: true\n"
}

// open opens the shop's database as the app does, without migrating.
func (s *shop) open(t *testing.T) *gorm.DB {
	t.Helper()
	g, err := db.Open(s.cfg)
	require.NoError(t, err)
	t.Cleanup(func() {
		if sqlDB, err := g.DB(); err == nil {
			_ = sqlDB.Close()
		}
	})
	return g
}

// boot runs the real app graph on the shop (server.InitApp: the same Wire
// graph the binary runs, auto-migrate on) and serves it on 127.0.0.1.
func (s *shop) boot(t *testing.T, version string) (*server.App, string) {
	t.Helper()
	t.Setenv("JUSTMART_CLOUDFLARE_TUNNEL_TOKEN", "off")
	app, cleanup, err := server.InitApp(server.ConfigPath(s.cfgPath), server.BuildVersion(version), server.SPAHandler(http.NotFoundHandler()), nil, nil)
	require.NoError(t, err, "boot v2 on the v1.7.0 data")
	ctx, cancel := context.WithCancel(context.Background())
	require.NoError(t, app.Boot(ctx))
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	done := make(chan error, 1)
	go func() { done <- app.RunListener(ctx, ln) }()
	t.Cleanup(func() {
		cancel()
		select {
		case <-done:
		case <-time.After(30 * time.Second):
			t.Error("the app did not stop within 30s")
		}
		cleanup()
	})
	return app, "http://" + ln.Addr().String()
}

func (s *shop) backups(t *testing.T, g *gorm.DB) []*backupv1.Backup {
	t.Helper()
	svc := backup.NewBackupServiceWithDir(g, s.cfg, s.cfg.Backup.Directory)
	res, err := svc.ListBackups(context.Background(), connect.NewRequest(&backupv1.ListBackupsRequest{Limit: 100}))
	require.NoError(t, err)
	// Only the pre-upgrade ones: a booted app may also take its daily
	// automatic backup straight away.
	var out []*backupv1.Backup
	for _, b := range res.Msg.GetBackups() {
		if b.GetKind() == backupv1.BackupKind_BACKUP_KIND_PRE_UPGRADE {
			out = append(out, b)
		}
	}
	return out
}

func copyFile(t *testing.T, src, dst string) {
	t.Helper()
	in, err := os.Open(src)
	require.NoError(t, err)
	defer in.Close()
	out, err := os.Create(dst)
	require.NoError(t, err)
	_, err = io.Copy(out, in)
	require.NoError(t, err)
	require.NoError(t, out.Close())
}

// loadPGFixture creates a throwaway DATABASE (an upgrade restore swaps whole
// databases, so never the shared per-test schema) and loads the plain-SQL
// fixture into it with psql. Needs psql + pg_dump of the server's major on
// PATH, like the backup restore tests (CI installs them); skips otherwise.
func loadPGFixture(t *testing.T, cfg *config.Config, file string) {
	t.Helper()
	psql, err := exec.LookPath("psql")
	if err != nil {
		t.Skipf("psql not on PATH (%v): skipping the Postgres upgrade test", err)
	}
	if _, err := exec.LookPath("pg_dump"); err != nil {
		t.Skipf("pg_dump not on PATH (%v): skipping the Postgres upgrade test", err)
	}
	var b [4]byte
	_, _ = rand.Read(b[:])
	name := "jm_upgrade_test_" + hex.EncodeToString(b[:])
	adminCfg := cfg.Database
	adminCfg.Name = "postgres"
	admin, err := gorm.Open(postgres.Open(adminCfg.DSN()), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, admin.Exec(`CREATE DATABASE "`+name+`"`).Error)
	cfg.Database.Name = name
	t.Cleanup(func() {
		var left []string
		admin.Raw(`SELECT datname FROM pg_database WHERE datname LIKE ?`, name+"%").Scan(&left)
		for _, d := range left {
			_ = admin.Exec(`DROP DATABASE IF EXISTS "` + d + `" WITH (FORCE)`).Error
		}
		if a, err := admin.DB(); err == nil {
			_ = a.Close()
		}
	})

	// psql 17.5 and older do not know pg_dump 18's \restrict lines.
	f, err := os.Open(file)
	require.NoError(t, err)
	defer f.Close()
	var sqlText strings.Builder
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 64<<20)
	for sc.Scan() {
		line := sc.Text()
		if strings.HasPrefix(line, `\restrict`) || strings.HasPrefix(line, `\unrestrict`) {
			continue
		}
		sqlText.WriteString(line)
		sqlText.WriteByte('\n')
	}
	require.NoError(t, sc.Err())
	d := cfg.Database
	cmd := exec.Command(psql, "--host="+d.Host, fmt.Sprintf("--port=%d", d.Port), "--username="+d.User,
		"--dbname="+name, "--no-password", "--quiet", "--no-psqlrc", "-v", "ON_ERROR_STOP=1", "--single-transaction", "--file=-")
	cmd.Env = append(os.Environ(), "PGPASSWORD="+d.Password)
	cmd.Stdin = strings.NewReader(sqlText.String())
	out, err := cmd.CombinedOutput()
	require.NoError(t, err, "psql: %s", out)
}

// snapshot is everything the upgrade must leave exactly as v1.7.0 wrote it,
// one deterministic text per query (values compared as the engine prints
// them, before vs after on the same engine).
func snapshot(t *testing.T, g *gorm.DB) map[string]string {
	t.Helper()
	sqlDB, err := g.DB()
	require.NoError(t, err)
	queries := map[string]string{
		"users":             `SELECT id, email, name, role, CAST(active AS TEXT) FROM users ORDER BY id`,
		"user_warehouses":   `SELECT user_id, warehouse_id FROM user_warehouses ORDER BY user_id, warehouse_id`,
		"warehouses":        `SELECT id, code, name FROM warehouses ORDER BY id`,
		"products":          `SELECT id, sku, name, unit_price, CAST(prescription_required AS TEXT), CAST(active AS TEXT) FROM products ORDER BY id`,
		"product_units":     `SELECT id, product_id, name, factor, sell_price FROM product_units ORDER BY id`,
		"price_tiers":       `SELECT id, product_id, min_qty, price FROM product_price_tiers ORDER BY id`,
		"batches":           `SELECT id, product_id, batch_number, CAST(expiry_date AS TEXT), cost_price FROM batches ORDER BY id`,
		"stock_per_wh":      `SELECT warehouse_id, batch_id, SUM(qty) FROM stock_movements GROUP BY warehouse_id, batch_id ORDER BY warehouse_id, batch_id`,
		"stock_movements":   `SELECT COUNT(*), SUM(qty) FROM stock_movements`,
		"sales":             `SELECT id, status, total, CAST(payment_source AS TEXT), warehouse_id, cashier_user_id, CAST(completed_at AS TEXT), CAST(refunded_at AS TEXT) FROM sales ORDER BY id`,
		"sales_totals":      `SELECT status, COUNT(*), SUM(total) FROM sales GROUP BY status ORDER BY status`,
		"sale_items":        `SELECT id, sale_id, product_id, qty, line_total FROM sale_items ORDER BY id`,
		"purchase_orders":   `SELECT id, status, supplier_id, warehouse_id FROM purchase_orders ORDER BY id`,
		"purchase_receipts": `SELECT id, purchase_order_id, CAST(received_at AS TEXT) FROM purchase_receipts ORDER BY id`,
		"transfers":         `SELECT id, from_warehouse_id, to_warehouse_id FROM stock_transfers ORDER BY id`,
		"stocktakes":        `SELECT id, status FROM stocktake_sessions ORDER BY id`,
		"prescriptions":     `SELECT id, customer_id, CAST(issued_at AS TEXT) FROM prescriptions ORDER BY id`,
		"suppliers":         `SELECT id, code, name FROM suppliers ORDER BY id`,
		"manufacturers":     `SELECT id, code, name FROM manufacturers ORDER BY id`,
		"customers":         `SELECT id, name FROM customers ORDER BY id`,
	}
	out := map[string]string{}
	for name, q := range queries {
		out[name] = rowsText(t, sqlDB, q)
	}
	return out
}

func rowsText(t *testing.T, sqlDB *sql.DB, q string) string {
	t.Helper()
	rows, err := sqlDB.Query(q)
	require.NoError(t, err, q)
	defer rows.Close()
	cols, err := rows.Columns()
	require.NoError(t, err)
	var b strings.Builder
	n := 0
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		require.NoError(t, rows.Scan(ptrs...))
		for i, v := range vals {
			if i > 0 {
				b.WriteByte('|')
			}
			switch x := v.(type) {
			case []byte:
				b.Write(x)
			case nil:
				b.WriteString("NULL")
			case time.Time:
				b.WriteString(x.UTC().Format(time.RFC3339Nano))
			default:
				fmt.Fprint(&b, x)
			}
		}
		b.WriteByte('\n')
		n++
	}
	require.NoError(t, rows.Err())
	return fmt.Sprintf("%d rows\n%s", n, b.String())
}

// sqliteSettings is the stored app settings, key -> value.
func settings(t *testing.T, g *gorm.DB) map[string]string {
	t.Helper()
	var rows []struct{ Key, Value string }
	require.NoError(t, g.Raw(`SELECT key, value FROM app_settings`).Scan(&rows).Error)
	out := map[string]string{}
	for _, r := range rows {
		out[r.Key] = r.Value
	}
	return out
}

func tables(t *testing.T, g *gorm.DB, driver string) []string {
	t.Helper()
	var names []string
	q := `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`
	if driver != "sqlite" {
		q = `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY table_name`
	}
	require.NoError(t, g.Raw(q).Scan(&names).Error)
	return names
}

func version(t *testing.T, g *gorm.DB, driver string) int64 {
	t.Helper()
	sqlDB, err := g.DB()
	require.NoError(t, err)
	v, err := dbmigrate.CurrentVersion(sqlDB, driver)
	require.NoError(t, err)
	return v
}

func login(t *testing.T, base, email string) *userv1.User {
	t.Helper()
	auth := userifacev1connect.NewAuthServiceClient(http.DefaultClient, base+"/api")
	res, err := auth.Login(context.Background(), connect.NewRequest(&userv1.LoginRequest{Email: email, Password: fixturePassword}))
	require.NoError(t, err, "login %s after the upgrade", email)
	r := connect.NewRequest(&userv1.MeRequest{})
	r.Header().Set("Authorization", "Bearer "+res.Msg.GetAccessToken())
	me, err := auth.Me(context.Background(), r)
	require.NoError(t, err, "me %s", email)
	return me.Msg.GetUser()
}

// withFailingMigration is the embedded migration set plus one that fails
// half-way: NO TRANSACTION, so its first statement stays behind and only the
// restore can remove it.
func withFailingMigration(driver string) fs.FS {
	src := migrations.FS(driver)
	m := fstest.MapFS{}
	entries, _ := fs.ReadDir(src, ".")
	for _, e := range entries {
		b, _ := fs.ReadFile(src, e.Name())
		m[e.Name()] = &fstest.MapFile{Data: b}
	}
	m["09999_upgrade_test_fails.sql"] = &fstest.MapFile{Data: []byte(
		"-- +goose NO TRANSACTION\n-- +goose Up\n" +
			"CREATE TABLE upgrade_test_probe (id INTEGER);\n" +
			"INSERT INTO upgrade_test_no_such_table VALUES (1);\n" +
			"-- +goose Down\nDROP TABLE IF EXISTS upgrade_test_probe;\n")}
	return m
}

func requireNoMarker(t *testing.T, s *shop) {
	t.Helper()
	_, err := os.Stat(markerPath(s))
	// Linux answers ENOTDIR when the backup folder is a file (UPG-5); there is
	// no marker either way.
	if !errors.Is(err, syscall.ENOTDIR) {
		require.ErrorIs(t, err, os.ErrNotExist, "the upgrade marker must be gone")
	}
}

func ctxBG() context.Context { return context.Background() }
