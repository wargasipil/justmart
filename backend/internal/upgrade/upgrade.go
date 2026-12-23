// Package upgrade makes the boot-time database upgrade safe: a shop that
// starts a newer release on a database made by an older one either ends up
// fully upgraded, or with its data exactly as it was before the upgrade.
//
// At boot, before any migration is applied to a database that is not fresh
// and not at this binary's newest schema:
//
//  1. a pre-upgrade backup is taken, in the backup service's own format so
//     Pengaturan ▸ Cadangan lists it ("Sebelum pembaruan v1.7.0 → v2.0.0");
//     no backup = no upgrade (escape hatch: backup.pre_upgrade: false);
//  2. a marker naming that backup is written next to the database;
//  3. the migrations run;
//  4. success removes the marker; a failure puts the backup back, removes the
//     marker, records the failure and stops the process with ExitNotApplied;
//  5. a marker found at boot means the last upgrade was cut off (power cut,
//     killed process, e.g. between sqlite 00075's DROP and RENAME of users):
//     the backup is put back first, then the upgrade runs again.
//
// The exit codes let the portable launcher (and the binary itself, see
// update.RollbackAfterFailedUpgrade) go back to the previous release.
package upgrade

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/dbmigrate"
	"github.com/justmart/backend/internal/service/backup"
	"github.com/justmart/backend/migrations"
)

// Exit codes of a boot that stopped because of the upgrade.
const (
	// ExitNotApplied: the upgrade did not happen and the data is exactly as it
	// was before (the migrations failed and the backup was put back, or the
	// backup could not be made so nothing was touched). Safe to run the
	// previous release on it.
	ExitNotApplied = 3
	// ExitRestoreFailed: a migration failed (or an earlier upgrade was cut off)
	// and putting the backup back failed too. The data may be half-upgraded:
	// do NOT start the previous release on it; the next boot of this release
	// tries the restore again (the marker stays).
	ExitRestoreFailed = 4
)

// Error is a boot stopped by the upgrade. ExitCode is what the process exits
// with; the message is the one line the log shows.
type Error struct {
	Code   int
	Backup string // the pre-upgrade backup, "" when none was made
	Err    error
}

func (e *Error) Error() string { return e.Err.Error() }
func (e *Error) Unwrap() error { return e.Err }

// ExitCode lets main pick the process exit code.
func (e *Error) ExitCode() int { return e.Code }

// ExitCodeOf returns the exit code an error asks for: the upgrade's own codes,
// else 1.
func ExitCodeOf(err error) int {
	var ue *Error
	if errors.As(err, &ue) {
		return ue.Code
	}
	return 1
}

// Options are the seams the tests use; production passes the zero value.
type Options struct {
	// Migrations replaces the embedded migration set (a test adds a failing
	// migration). nil = migrations.FS(driver).
	Migrations fs.FS
	// AppVersion is this binary's release label ("v2.0.0"; "dev" unstamped).
	AppVersion string
	// migrate replaces the goose run (white-box tests simulate a crash).
	migrate func(ctx context.Context) error
}

// marker is the upgrade-in-progress file, JSON, next to the database.
type marker struct {
	Backup     string    `json:"backup"`      // pre-upgrade backup name ("" = fresh install)
	BackupDir  string    `json:"backup_dir"`  // the backup directory it lives in
	Fresh      bool      `json:"fresh"`       // the database was empty (no backup taken)
	FromSchema int64     `json:"from_schema"` // goose version before
	ToSchema   int64     `json:"to_schema"`   // goose version this binary brings
	AppVersion string    `json:"app_version"` // the binary that started it
	StartedAt  time.Time `json:"started_at"`
}

// failure records an upgrade that failed and was undone, so a service manager
// restarting the binary every few seconds does not take a new backup and fail
// again each time. Same binary + same target = stop at once.
type failure struct {
	AppVersion string    `json:"app_version"`
	ToSchema   int64     `json:"to_schema"`
	Backup     string    `json:"backup"`
	Error      string    `json:"error"`
	At         time.Time `json:"at"`
}

// Run brings the database to this binary's schema, safely (see the package
// doc). Called at boot instead of dbmigrate.Run when auto_migrate is on.
func Run(ctx context.Context, gormDB *gorm.DB, cfg *config.Config, opt Options) error {
	driver := cfg.Database.DriverName()
	fsys := opt.Migrations
	if fsys == nil {
		fsys = migrations.FS(driver)
	}
	sqlDB, err := gormDB.DB()
	if err != nil {
		return err
	}
	migrate := opt.migrate
	if migrate == nil {
		migrate = func(context.Context) error { return dbmigrate.RunFS(sqlDB, driver, fsys) }
	}
	svc := backup.NewBackupService(gormDB, cfg)
	svc.SetAppVersion(opt.AppVersion)
	paths := markerPaths(cfg, svc.Directory())
	latest := dbmigrate.LatestVersionFS(fsys)

	// 5. A cut-off upgrade: put its backup back before anything else.
	resumed, err := readMarker(paths.marker)
	if err != nil {
		return &Error{Code: ExitRestoreFailed, Err: fmt.Errorf(
			"upgrade marker %s is unreadable: %w. "+
				"Tanda pembaruan rusak; jangan jalankan versi lama, periksa log dan cadangan terbaru", paths.marker, err)}
	}
	if resumed != nil {
		if err := recoverInterrupted(ctx, gormDB, cfg, svc, resumed, driver); err != nil {
			slog.Error("PEMBARUAN SEBELUMNYA TERPUTUS dan data belum bisa dikembalikan / "+
				"the previous upgrade was cut off and its backup could not be put back",
				"backup", resumed.Backup, "marker", paths.marker, "error", err)
			return &Error{Code: ExitRestoreFailed, Backup: resumed.Backup, Err: fmt.Errorf(
				"restore after an interrupted upgrade (backup %s): %w", resumed.Backup, err)}
		}
		slog.Warn("pembaruan sebelumnya terputus; data dikembalikan dari cadangan, pembaruan diulang / "+
			"the previous upgrade was cut off; the data was put back from its backup and the upgrade runs again",
			"backup", resumed.Backup, "from_schema", resumed.FromSchema, "to_schema", latest)
	}

	current, err := dbmigrate.CurrentVersion(sqlDB, driver)
	if err != nil {
		return fmt.Errorf("read the schema version: %w", err)
	}
	if current >= latest {
		// Nothing to upgrade (goose still runs: it is a no-op that also
		// catches a database newer than this binary the same way as before).
		if resumed != nil {
			_ = os.Remove(paths.marker)
		}
		return migrate(ctx)
	}

	// A fresh database: nothing to back up. The marker still guards the first
	// migration run, so a cut-off install starts clean next time.
	if current == 0 {
		m := &marker{Fresh: true, ToSchema: latest, AppVersion: opt.AppVersion, StartedAt: time.Now()}
		if err := writeMarker(paths.marker, m); err != nil {
			return fmt.Errorf("write upgrade marker: %w", err)
		}
		if err := migrate(ctx); err != nil {
			return err // the marker stays: the next boot resets the empty schema
		}
		return os.Remove(paths.marker)
	}

	from := upgradeInfo(current, latest, opt.AppVersion)
	if !cfg.Backup.PreUpgradeEnabled() {
		slog.Warn("pembaruan database TANPA cadangan (backup.pre_upgrade: false) / "+
			"upgrading the database WITHOUT a backup (backup.pre_upgrade: false)",
			"from_schema", current, "to_schema", latest)
		return migrate(ctx)
	}

	if f, _ := readFailure(paths.failed); f != nil && f.AppVersion == opt.AppVersion &&
		f.ToSchema == latest && opt.AppVersion != "" && opt.AppVersion != "dev" {
		return &Error{Code: ExitNotApplied, Backup: f.Backup, Err: fmt.Errorf(
			"pembaruan ke %s sudah pernah gagal (%s); data tetap seperti sebelumnya. "+
				"Hapus %s untuk mencoba lagi / the upgrade to %s already failed (%s); "+
				"the data is unchanged. Delete %s to try again",
			opt.AppVersion, f.Error, paths.failed, opt.AppVersion, f.Error, paths.failed)}
	}

	// 1. The backup, or no upgrade. A resumed upgrade already has one: the data
	// was just put back from it, so it is the backup of exactly this data.
	var name string
	if resumed != nil && !resumed.Fresh && resumed.Backup != "" && svc.HasBackup(resumed.Backup) {
		name = resumed.Backup
	} else {
		name, err = takeBackup(ctx, svc, from)
	}
	if err != nil {
		slog.Error("PEMBARUAN DIBATALKAN: cadangan sebelum pembaruan tidak bisa dibuat, data tidak diubah / "+
			"UPGRADE NOT STARTED: the pre-upgrade backup could not be made, the data was not changed",
			"from_schema", current, "to_schema", latest, "error", err,
			"escape_hatch", "backup.pre_upgrade: false (config.yaml) or JUSTMART_BACKUP_PRE_UPGRADE=false")
		return &Error{Code: ExitNotApplied, Err: fmt.Errorf("pre-upgrade backup: %w", err)}
	}
	slog.Info("cadangan sebelum pembaruan dibuat / pre-upgrade backup made",
		"backup", name, "from", backup.UpgradeLabel(from.FromApp, from.FromSchema),
		"to", backup.UpgradeLabel(from.ToApp, from.ToSchema))

	// 2. The marker.
	m := &marker{Backup: name, BackupDir: svc.Directory(), FromSchema: current, ToSchema: latest,
		AppVersion: opt.AppVersion, StartedAt: time.Now()}
	if err := writeMarker(paths.marker, m); err != nil {
		return &Error{Code: ExitNotApplied, Backup: name, Err: fmt.Errorf("write upgrade marker: %w", err)}
	}

	// 3. The migrations.
	migErr := migrate(ctx)
	if migErr == nil {
		if err := os.Remove(paths.marker); err != nil {
			return fmt.Errorf("remove upgrade marker: %w", err)
		}
		_ = os.Remove(paths.failed)
		slog.Info("database diperbarui / database upgraded", "from_schema", current, "to_schema", latest, "backup", name)
		return nil
	}

	// 4. Undo.
	if rerr := svc.RestoreForUpgrade(context.WithoutCancel(ctx), name); rerr != nil {
		slog.Error("PEMBARUAN GAGAL dan data BELUM bisa dikembalikan; jangan jalankan versi lama, "+
			"jalankan versi ini lagi atau pulihkan cadangan secara manual / "+
			"UPGRADE FAILED and the data could NOT be put back; do not start the previous release, "+
			"start this one again or restore the backup by hand",
			"failed", migErr, "restore_error", rerr, "backup", name, "backup_dir", svc.Directory())
		return &Error{Code: ExitRestoreFailed, Backup: name, Err: fmt.Errorf(
			"upgrade failed (%v) and restoring backup %s failed: %w", migErr, name, rerr)}
	}
	_ = os.Remove(paths.marker)
	_ = writeFailure(paths.failed, &failure{AppVersion: opt.AppVersion, ToSchema: latest, Backup: name,
		Error: firstLine(migErr.Error()), At: time.Now()})
	slog.Error("PEMBARUAN GAGAL, data sudah dikembalikan seperti sebelum pembaruan / "+
		"UPGRADE FAILED, the data is back exactly as it was before the upgrade",
		"failed", firstLine(migErr.Error()), "backup", name,
		"from", backup.UpgradeLabel(from.FromApp, from.FromSchema),
		"to", backup.UpgradeLabel(from.ToApp, from.ToSchema))
	return &Error{Code: ExitNotApplied, Backup: name, Err: fmt.Errorf("upgrade failed, data restored from %s: %w", name, migErr)}
}

// takeBackup checks the disk and the restore path first, then backs up.
func takeBackup(ctx context.Context, svc *backup.Backups, info backup.UpgradeInfo) (string, error) {
	if reason := svc.CanRestoreForUpgrade(ctx); reason != "" {
		return "", fmt.Errorf("a failed upgrade could not be undone on this host (%s)", reason)
	}
	if err := os.MkdirAll(svc.Directory(), 0o755); err != nil {
		return "", fmt.Errorf("backup directory %s: %w", svc.Directory(), err)
	}
	need, err := svc.EstimateBackupBytes(ctx)
	if err != nil {
		return "", fmt.Errorf("size of the database: %w", err)
	}
	// The backup, plus as much again for the migrations to work in (a table
	// rebuild copies the table), plus a margin.
	need = need*2 + 64<<20
	if free, ferr := freeBytes(svc.Directory()); ferr == nil && free < uint64(need) {
		return "", fmt.Errorf("not enough free disk in %s: %d MB free, about %d MB needed",
			svc.Directory(), free>>20, need>>20)
	} else if ferr != nil {
		slog.Warn("could not read the free disk space; backing up anyway", "dir", svc.Directory(), "error", ferr)
	}
	return svc.CreatePreUpgradeBackup(ctx, info)
}

// recoverInterrupted undoes a cut-off upgrade: it puts the upgrade's backup
// back (or, for a cut-off fresh install, empties the half-made schema). The
// marker stays until the upgrade that follows succeeds or is undone, so a
// second power cut during this restore is recovered the same way.
func recoverInterrupted(ctx context.Context, gormDB *gorm.DB, cfg *config.Config, svc *backup.Backups, m *marker, driver string) error {
	if m.Fresh {
		return resetFresh(ctx, gormDB, driver)
	}
	if m.Backup == "" {
		return errors.New("the marker names no backup")
	}
	if m.BackupDir != "" && filepath.Clean(m.BackupDir) != filepath.Clean(svc.Directory()) {
		svc = backup.NewBackupServiceWithDir(gormDB, cfg, m.BackupDir)
	}
	if !svc.HasBackup(m.Backup) {
		return fmt.Errorf("backup %s is missing from %s", m.Backup, svc.Directory())
	}
	return svc.RestoreForUpgrade(context.WithoutCancel(ctx), m.Backup)
}

// upgradeInfo labels both sides of the upgrade.
func upgradeInfo(from, to int64, appVersion string) backup.UpgradeInfo {
	info := backup.UpgradeInfo{FromSchema: from, ToSchema: to, FromApp: releaseOfSchema[from]}
	if appVersion != "" && appVersion != "dev" {
		info.ToApp = appVersion
	}
	return info
}

// releaseOfSchema names the release a schema version belongs to, where only
// one release shipped it (a version several releases share is shown as
// "skema N" instead of a guess).
var releaseOfSchema = map[int64]string{
	65: "v1.7.0",
	61: "v1.4.0",
}

type paths struct{ marker, failed string }

// markerPaths: SQLite keeps both files next to the database file; Postgres
// (no file of its own) in the backup directory, named after the database.
func markerPaths(cfg *config.Config, backupDir string) paths {
	if cfg.Database.DriverName() == "sqlite" {
		db := cfg.Database.SQLitePath()
		return paths{marker: db + ".upgrade.json", failed: db + ".upgrade-failed.json"}
	}
	base := filepath.Join(backupDir, "upgrade-"+cfg.Database.Name)
	return paths{marker: base + ".json", failed: base + "-failed.json"}
}

func readMarker(path string) (*marker, error) {
	b, err := os.ReadFile(path)
	// A backup folder that is not a folder (a file in its place) holds no
	// marker either: Windows says "not found", Linux says ENOTDIR. The backup
	// step then refuses with ExitNotApplied, the data untouched (UPG-5).
	if errors.Is(err, os.ErrNotExist) || errors.Is(err, syscall.ENOTDIR) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var m marker
	if err := json.Unmarshal(b, &m); err != nil {
		return nil, err
	}
	return &m, nil
}

func readFailure(path string) (*failure, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	var f failure
	if err := json.Unmarshal(b, &f); err != nil {
		return nil, err
	}
	return &f, nil
}

func writeMarker(path string, m *marker) error   { return writeJSON(path, m) }
func writeFailure(path string, f *failure) error { return writeJSON(path, f) }

// writeJSON writes atomically and durably: temp file, fsync, rename. The marker
// must be on disk before the first migration touches the database.
func writeJSON(path string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	if _, err := f.Write(append(b, '\n')); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		os.Remove(tmp)
		return err
	}
	if err := f.Close(); err != nil {
		os.Remove(tmp)
		return err
	}
	return os.Rename(tmp, path)
}

func firstLine(s string) string {
	s, _, _ = strings.Cut(strings.TrimSpace(s), "\n")
	return s
}
