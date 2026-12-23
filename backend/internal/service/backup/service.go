// Package backup implements backup_iface.v1's BackupService — OWNER-only
// Create / List / Delete of per-timestamp pg_dump (Postgres) or VACUUM INTO
// (SQLite) archives. One RPC per file; shared helpers in helpers.go; the
// pg_dump binary resolver lives in pgdump.go.
package backup

import (
	"context"
	"path/filepath"
	"sync"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/maintenance"
)

// Backups writes per-timestamp pg_dump archives into a configured directory:
//
//	<cfg.Backup.Directory>/backup_<YYYY-mm-dd_HHMMSS>/
//	  database.sql.gz   (pg_dump --compress=6 output)
//	  manifest.txt      (created_at + db/schema versions + size_bytes)
//
// All RPCs are OWNER-only (enforced at the proto layer via allowed_roles).
//
// Restore (restore.go) closes the maintenance gate, takes a pre-restore
// backup, replaces the data per engine (restore_sqlite.go /
// restore_postgres.go), migrates it, and signs every session out. The daily
// schedule lives in schedule.go.
type Backups struct {
	db        *gorm.DB
	cfg       *config.Config
	directory string // absolute or CWD-relative; created lazily on Create.
	// appVersion is the running build's label for new manifests (SetAppVersion).
	appVersion string
	// pgToolsDir is where resolvePgDump caches an auto-downloaded pg_dump
	// (Windows dev fallback). Empty disables caching/auto-download.
	pgToolsDir string
	// autoFetchPgDump enables the EDB binaries auto-download on Windows when
	// no pg_dump is found on PATH or bundled next to the justmart binary.
	// Production (NewBackupService) is true; tests (NewBackupServiceWithDir) are
	// false so a missing pg_dump skips cleanly without downloading 75 MB.
	autoFetchPgDump bool

	// Wired by the server (SetRuntime); nil in most tests.
	gate         *maintenance.Gate
	issuer       *auth.Issuer
	afterRestore func(ctx context.Context) error

	// restore progress, read by GetRestoreStatus (public).
	restoreMu sync.Mutex
	restore   restoreState
	// runMu serializes backup runs (manual, scheduled, pre-restore) and the
	// restore itself.
	runMu sync.Mutex
}

// SetRuntime wires what a restore needs from the running server: the
// maintenance gate that blocks other requests, the token issuer whose
// not-before signs every session out, and the boot steps to re-run on the
// restored data (bootstrap owner, seeds, report tables).
func (s *Backups) SetRuntime(gate *maintenance.Gate, issuer *auth.Issuer) {
	s.gate = gate
	s.issuer = issuer
}

// SetAfterRestore sets the boot steps re-run on restored data (App.Boot wires
// it: the App exists only after the Wire graph is built).
func (s *Backups) SetAfterRestore(fn func(ctx context.Context) error) { s.afterRestore = fn }

// NewBackupService uses cfg.Backup.Directory + cfg.Backup.PgToolsDir and enables
// auto-fetch. Test code uses NewBackupServiceWithDir.
func NewBackupService(db *gorm.DB, cfg *config.Config) *Backups {
	return &Backups{
		db:              db,
		cfg:             cfg,
		directory:       cfg.Backup.Directory,
		pgToolsDir:      cfg.Backup.PgToolsDir,
		autoFetchPgDump: true,
	}
}

// NewBackupServiceWithDir is the test constructor — point it at t.TempDir().
// Tests keep autoFetchPgDump false so a missing pg_dump fails fast (via the
// existing LookPath skip guard) instead of triggering a 75 MB download.
func NewBackupServiceWithDir(db *gorm.DB, cfg *config.Config, directory string) *Backups {
	return &Backups{
		db:              db,
		cfg:             cfg,
		directory:       directory,
		pgToolsDir:      filepath.Join(directory, "_pgtools"),
		autoFetchPgDump: false,
	}
}
