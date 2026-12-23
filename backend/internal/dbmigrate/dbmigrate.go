// Package dbmigrate runs the embedded goose migrations against a live DB.
// Used by the server on boot (auto-migrate) so a freshly deployed binary brings
// its own schema up to date with no separate migrate step.
package dbmigrate

import (
	"database/sql"
	"fmt"
	"io/fs"
	"sync"

	"github.com/pressly/goose/v3"

	"github.com/justmart/backend/migrations"
)

// gooseDialect maps a config driver name to the goose dialect string.
func gooseDialect(driver string) string {
	if driver == "sqlite" {
		return "sqlite3"
	}
	return "postgres"
}

// mu serializes the goose runs of this package: goose keeps its base FS and
// dialect in package globals, so two runs with different migration sets (an
// upgrade test's own set next to the embedded one) must not interleave.
var mu sync.Mutex

// Run applies all pending migrations embedded in the binary for the given
// driver ("postgres" or "sqlite"). Idempotent: a fully-migrated DB is a no-op.
func Run(sqlDB *sql.DB, driver string) error {
	return RunFS(sqlDB, driver, migrations.FS(driver))
}

// RunFS is Run with the migration set given: the embedded one in production,
// the embedded one plus a deliberately failing migration in the upgrade tests.
func RunFS(sqlDB *sql.DB, driver string, fsys fs.FS) error {
	mu.Lock()
	defer mu.Unlock()
	migrations.SetActiveDriver(driver) // lets Go migrations (00040) branch on engine
	goose.SetBaseFS(fsys)
	if err := goose.SetDialect(gooseDialect(driver)); err != nil {
		return fmt.Errorf("goose dialect: %w", err)
	}
	// "." is the root of the embedded FS (migrations live at the top level).
	if err := goose.Up(sqlDB, "."); err != nil {
		return fmt.Errorf("goose up: %w", err)
	}
	return nil
}

// RunUpTo applies the migrations of fsys up to and including version: the
// upgrade tests stop a database part-way, as a cut-off upgrade would.
func RunUpTo(sqlDB *sql.DB, driver string, fsys fs.FS, version int64) error {
	mu.Lock()
	defer mu.Unlock()
	migrations.SetActiveDriver(driver)
	goose.SetBaseFS(fsys)
	if err := goose.SetDialect(gooseDialect(driver)); err != nil {
		return fmt.Errorf("goose dialect: %w", err)
	}
	if err := goose.UpTo(sqlDB, ".", version); err != nil {
		return fmt.Errorf("goose up to %d: %w", version, err)
	}
	return nil
}

// CurrentVersion is the newest migration applied to the database, 0 when goose
// never ran on it (a fresh database). Unlike goose.GetDBVersion it never
// creates the version table: looking must not change a database.
func CurrentVersion(sqlDB *sql.DB, driver string) (int64, error) {
	var exists int
	q := `SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'goose_db_version'`
	if driver != "sqlite" {
		q = `SELECT COUNT(*) FROM information_schema.tables
			WHERE table_schema = current_schema() AND table_name = 'goose_db_version'`
	}
	if err := sqlDB.QueryRow(q).Scan(&exists); err != nil {
		return 0, err
	}
	if exists == 0 {
		return 0, nil
	}
	var v sql.NullInt64
	if err := sqlDB.QueryRow(`SELECT MAX(version_id) FROM goose_db_version WHERE is_applied`).Scan(&v); err != nil {
		return 0, err
	}
	return v.Int64, nil
}
