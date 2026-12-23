package backup

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"log/slog"

	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/dbmigrate"
)

// Postgres restore: load the dump into a FRESH database next to the live one,
// migrate it there, and only then swap the two by renaming. The live database
// is never written to, so any failure before the swap leaves it exactly as it
// was (the half-loaded copy is dropped); the swap itself is two renames, put
// back if the second fails.
//
// What it needs from the deployment (restoreSupportPostgres checks it, and
// the Cadangan card says which is missing instead of offering the button):
// pg_dump + psql, and a database user that may CREATE DATABASE and owns the
// live one. Docker (POSTGRES_USER is a superuser) and the Windows installer
// (initdb -U justmart) both have that; a managed Postgres usually does not.

func (s *Backups) pgTool(ctx context.Context, name string, autoFetch bool) (string, error) {
	pgDump, err := resolvePgDump(ctx, s.pgToolsDir, autoFetch)
	if err != nil {
		return "", err
	}
	if name == "pg_dump" {
		return pgDump, nil
	}
	exe := name
	if runtime.GOOS == "windows" {
		exe += ".exe"
	}
	p := filepath.Join(filepath.Dir(pgDump), exe)
	if _, err := os.Stat(p); err == nil {
		return p, nil
	}
	if p, err := exec.LookPath(name); err == nil {
		return p, nil
	}
	return "", fmt.Errorf("%s not found next to %s", name, pgDump)
}

// openPG opens a connection to another database of the same server.
func openPG(dbCfg config.Database, name string) (*gorm.DB, *sql.DB, error) {
	dbCfg.Name = name
	g, err := gorm.Open(postgres.Open(dbCfg.DSN()), &gorm.Config{})
	if err != nil {
		return nil, nil, err
	}
	sqlDB, err := g.DB()
	if err != nil {
		return nil, nil, err
	}
	return g, sqlDB, nil
}

// toolMajor runs `<tool> --version` ("pg_dump (PostgreSQL) 18.1") and returns
// the major version, 0 when unreadable.
func toolMajor(ctx context.Context, tool string) int {
	out, err := exec.CommandContext(ctx, tool, "--version").Output()
	if err != nil {
		return 0
	}
	fields := strings.Fields(string(out))
	if len(fields) == 0 {
		return 0
	}
	major, _, _ := strings.Cut(fields[len(fields)-1], ".")
	n, _ := strconv.Atoi(major)
	return n
}

func pgIdent(s string) string { return `"` + strings.ReplaceAll(s, `"`, `""`) + `"` }

// restoreSupportPostgres returns "" when this deployment can restore in-app,
// else the token that names what is missing.
func (s *Backups) restoreSupportPostgres(ctx context.Context) string {
	pgDump, err := s.pgTool(ctx, "pg_dump", false)
	if err != nil {
		return "backup.restore_no_pg_tools"
	}
	// pg_dump refuses a server of a newer major ("server version mismatch"),
	// so a too-old client could not even take the pre-restore backup.
	var serverNum int
	if err := s.db.WithContext(ctx).Raw(`SELECT current_setting('server_version_num')::int`).Scan(&serverNum).Error; err == nil {
		if tool := toolMajor(ctx, pgDump); tool > 0 && tool < serverNum/10000 {
			return "backup.restore_old_pg_tools"
		}
	}
	if _, err := s.pgTool(ctx, "psql", false); err != nil {
		return "backup.restore_no_pg_tools"
	}
	var ok bool
	if err := s.db.WithContext(ctx).Raw(`SELECT COALESCE((SELECT rolsuper OR rolcreatedb FROM pg_roles WHERE rolname = current_user), false)`).
		Scan(&ok).Error; err != nil || !ok {
		return "backup.restore_no_createdb"
	}
	if err := s.db.WithContext(ctx).Raw(`SELECT COALESCE((SELECT r.rolsuper OR d.datdba = r.oid
		FROM pg_database d, pg_roles r WHERE d.datname = current_database() AND r.rolname = current_user), false)`).
		Scan(&ok).Error; err != nil || !ok {
		return "backup.restore_not_owner"
	}
	return ""
}

func (s *Backups) restorePostgres(ctx context.Context, dump string) error {
	return s.restorePostgresDump(ctx, dump, true)
}

// restorePostgresDump is restorePostgres with the migrate step optional: an
// upgrade that failed puts its pre-upgrade backup back AS IT WAS (migrating it
// again would only fail the same way), so it passes migrate=false.
func (s *Backups) restorePostgresDump(ctx context.Context, dump string, migrate bool) (err error) {
	live := s.cfg.Database.Name
	stamp := time.Now().Format("20060102150405")
	tmp := live + "_restore_" + stamp
	old := live + "_prerestore_" + stamp

	psql, err := s.pgTool(ctx, "psql", false)
	if err != nil {
		return err
	}
	admin, adminSQL, err := openPG(s.cfg.Database, "postgres")
	if err != nil {
		return fmt.Errorf("connect to the maintenance database: %w", err)
	}
	defer adminSQL.Close()

	if err := admin.Exec(`CREATE DATABASE ` + pgIdent(tmp)).Error; err != nil {
		return fmt.Errorf("create %s: %w", tmp, err)
	}
	swapped := false
	defer func() {
		if !swapped {
			_ = admin.Exec(`DROP DATABASE IF EXISTS ` + pgIdent(tmp) + ` WITH (FORCE)`).Error
		}
	}()

	// 1. Load the dump into the fresh database, all or nothing.
	in, err := openDump(dump)
	if err != nil {
		return err
	}
	db := s.cfg.Database
	cmd := exec.CommandContext(ctx, psql,
		"--host="+db.Host, "--port="+strconv.Itoa(db.Port), "--username="+db.User,
		"--dbname="+tmp, "--no-password", "--quiet", "--no-psqlrc",
		"-v", "ON_ERROR_STOP=1", "--single-transaction", "--file=-",
	)
	cmd.Env = append(os.Environ(), "PGPASSWORD="+db.Password)
	cmd.Stdin = in
	stderr := &strings.Builder{}
	cmd.Stderr = stderr
	cmd.Stdout = stderr
	runErr := cmd.Run()
	in.Close()
	if runErr != nil {
		return fmt.Errorf("psql: %s %v", strings.TrimSpace(stderr.String()), runErr)
	}

	// 2. Bring it to this app's schema while it is still offline.
	if migrate {
		s.setStep(backupifacev1.RestoreStep_RESTORE_STEP_MIGRATING)
		_, tmpSQL, err := openPG(s.cfg.Database, tmp)
		if err != nil {
			return err
		}
		migErr := dbmigrate.Run(tmpSQL, "postgres")
		tmpSQL.Close()
		if migErr != nil {
			return fmt.Errorf("migrate restored data: %w", migErr)
		}
	}

	// 3. Swap. No new connection may reach the live database, ours included.
	if err := admin.Exec(`ALTER DATABASE ` + pgIdent(live) + ` ALLOW_CONNECTIONS false`).Error; err != nil {
		return fmt.Errorf("lock %s: %w", live, err)
	}
	reallow := func(name string) {
		_ = admin.Exec(`ALTER DATABASE ` + pgIdent(name) + ` ALLOW_CONNECTIONS true`).Error
	}
	liveSQL, err := s.db.DB()
	if err != nil {
		reallow(live)
		return err
	}
	var renameErr error
	for range 10 {
		liveSQL.SetMaxIdleConns(0) // closes our idle connections now
		_ = admin.Exec(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
			WHERE datname = ? AND pid <> pg_backend_pid()`, live).Error
		if renameErr = admin.Exec(`ALTER DATABASE ` + pgIdent(live) + ` RENAME TO ` + pgIdent(old)).Error; renameErr == nil {
			break
		}
		time.Sleep(200 * time.Millisecond)
	}
	liveSQL.SetMaxIdleConns(2)
	if renameErr != nil {
		reallow(live)
		return fmt.Errorf("rename %s: %w", live, renameErr)
	}
	if err := admin.Exec(`ALTER DATABASE ` + pgIdent(tmp) + ` RENAME TO ` + pgIdent(live)).Error; err != nil {
		// Put the original back under its name.
		if berr := admin.Exec(`ALTER DATABASE ` + pgIdent(old) + ` RENAME TO ` + pgIdent(live)).Error; berr != nil {
			return errors.Join(fmt.Errorf("rename restored database: %w", err), fmt.Errorf("put %s back: %w", live, berr))
		}
		reallow(live)
		return fmt.Errorf("rename restored database: %w", err)
	}
	swapped = true

	// 4. The pool reconnects by name, i.e. to the restored database. The old
	//    one is gone after this; the pre-restore backup is what undoes it.
	if err := liveSQL.PingContext(ctx); err != nil {
		// The data IS restored; a failed first ping only means the pool will
		// open its next connection on the next request.
		slog.Warn("restore: first ping after the swap failed", "error", err)
	}
	_ = admin.Exec(`DROP DATABASE IF EXISTS ` + pgIdent(old) + ` WITH (FORCE)`).Error
	return nil
}
