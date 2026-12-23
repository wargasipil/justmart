package backup

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"

	"github.com/justmart/backend/internal/service/common"
)

// The pre-upgrade backup (internal/upgrade): taken at boot, before a binary
// applies migrations to a database made by an older release, in the same
// backup_<ts>/ format as every other backup so Pengaturan ▸ Cadangan lists it
// ("Sebelum pembaruan v1.7.0 → v2.0.0") and the owner can restore it like any
// other. The upgrade puts it back on its own when a migration fails or an
// earlier upgrade was cut off (RestoreForUpgrade).

// UpgradeInfo is what a pre-upgrade backup records about the upgrade.
type UpgradeInfo struct {
	FromSchema, ToSchema int64  // goose versions: the database's and this binary's
	FromApp, ToApp       string // release labels ("v1.7.0"); "" = unknown
}

// UpgradeLabel is how the listing names one side of an upgrade: the release
// when it is known, else the schema version ("skema 65").
func UpgradeLabel(app string, schema int64) string {
	if app != "" {
		return app
	}
	if schema > 0 {
		return "skema " + strconv.FormatInt(schema, 10)
	}
	return ""
}

// CreatePreUpgradeBackup writes a pre_upgrade backup of the live database and
// returns its name. Nothing else may use the database meanwhile (the boot has
// not started serving yet).
func (s *Backups) CreatePreUpgradeBackup(ctx context.Context, info UpgradeInfo) (string, error) {
	s.runMu.Lock()
	defer s.runMu.Unlock()
	b, err := s.createBackup(ctx, kindPreUpgrade, "", &info)
	if err != nil {
		return "", err
	}
	return b.Name, nil
}

// RestoreForUpgrade puts a backup back EXACTLY as it was: unlike RestoreBackup
// it does not migrate the restored data, does not take a pre-restore backup
// (the live data is a half-done upgrade of this very backup) and does not sign
// anyone out (nothing is being served). SQLite replaces every table in one
// transaction on the pool's only connection, so a power cut during the restore
// leaves the half-upgraded data untouched and the next boot restores again;
// Postgres loads the dump into a fresh database and swaps it in by rename.
func (s *Backups) RestoreForUpgrade(ctx context.Context, name string) error {
	if !backupNameRe.MatchString(name) {
		return fmt.Errorf("not a backup name: %q", name)
	}
	dir := filepath.Join(s.directory, name)
	dump, engine, err := dumpFile(dir)
	if err != nil {
		return fmt.Errorf("backup %s: no database file in %s", name, dir)
	}
	if engine != s.engineName() {
		return fmt.Errorf("backup %s is a %s backup, this database is %s", name, engine, s.engineName())
	}
	if _, err := inspectDump(dump, engine); err != nil {
		return fmt.Errorf("backup %s is not readable: %w", name, err)
	}
	s.runMu.Lock()
	defer s.runMu.Unlock()
	if common.IsSQLite(s.db) {
		sqlDB, err := s.db.DB()
		if err != nil {
			return err
		}
		return s.copySQLite(ctx, sqlDB, dump)
	}
	return s.restorePostgresDump(ctx, dump, false)
}

// CanRestoreForUpgrade says whether a failed upgrade could be undone on this
// deployment ("" = yes, else the backup.* token naming what is missing). SQLite
// always can; Postgres needs psql and a user that may create and rename
// databases (restoreSupportPostgres).
func (s *Backups) CanRestoreForUpgrade(ctx context.Context) string {
	if common.IsSQLite(s.db) {
		return ""
	}
	return s.restoreSupportPostgres(ctx)
}

// Directory is the folder backups are written to.
func (s *Backups) Directory() string { return s.directory }

// HasBackup reports whether a backup directory with a database file exists.
func (s *Backups) HasBackup(name string) bool {
	if !backupNameRe.MatchString(name) {
		return false
	}
	_, _, err := dumpFile(filepath.Join(s.directory, name))
	return err == nil
}

// EstimateBackupBytes is roughly how much disk a backup of the live database
// takes: the SQLite file plus its WAL (VACUUM INTO writes at most that), or
// the Postgres database's size (a compressed dump is much smaller, so this
// errs on the safe side).
func (s *Backups) EstimateBackupBytes(ctx context.Context) (int64, error) {
	if common.IsSQLite(s.db) {
		var total int64
		path := s.cfg.Database.SQLitePath()
		for _, suffix := range []string{"", "-wal"} {
			if fi, err := os.Stat(path + suffix); err == nil {
				total += fi.Size()
			} else if suffix == "" && !errors.Is(err, os.ErrNotExist) {
				return 0, err
			}
		}
		return total, nil
	}
	var n int64
	err := s.db.WithContext(ctx).Raw(`SELECT pg_database_size(current_database())`).Scan(&n).Error
	return n, err
}
