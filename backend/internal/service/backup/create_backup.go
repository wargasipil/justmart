package backup

import (
	"context"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"connectrpc.com/connect"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// CreateBackup is "Cadangkan sekarang": a manual backup by the caller.
func (s *Backups) CreateBackup(
	ctx context.Context,
	_ *connect.Request[backupifacev1.CreateBackupRequest],
) (*connect.Response[backupifacev1.CreateBackupResponse], error) {
	s.runMu.Lock()
	defer s.runMu.Unlock()
	b, err := s.createBackup(ctx, kindManual, s.callerName(ctx), nil)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&backupifacev1.CreateBackupResponse{Backup: b}), nil
}

// createBackup writes one backup_<ts>/ directory: the engine's dump plus
// manifest.txt. On any failure the partial directory is removed so the
// listing never shows a half-baked backup. Callers hold runMu.
//
// up is set only for a pre_upgrade backup: the versions the boot upgrades
// between, written into the manifest.
func (s *Backups) createBackup(ctx context.Context, kind, by string, up *UpgradeInfo) (*backupifacev1.Backup, error) {
	name, dir, now, err := s.newBackupDir(time.Now())
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	committed := false
	defer func() {
		if !committed {
			_ = os.RemoveAll(dir)
		}
	}()

	// Produce the dump. SQLite: a consistent online snapshot via VACUUM INTO a
	// fresh .sqlite file (no external tooling). Postgres: pg_dump (.sql.gz).
	var dumpPath string
	if common.IsSQLite(s.db) {
		dumpPath = filepath.Join(dir, sqliteDumpFileName)
		if err := s.db.WithContext(ctx).Exec("VACUUM INTO ?", dumpPath).Error; err != nil {
			return nil, fmt.Errorf("sqlite backup: %w", err)
		}
	} else {
		dumpPath = filepath.Join(dir, dumpFileName)
		if err := s.pgDump(ctx, s.cfg.Database.Name, dumpPath); err != nil {
			return nil, err
		}
	}

	info, err := os.Stat(dumpPath)
	if err != nil {
		return nil, fmt.Errorf("stat dump: %w", err)
	}
	m := manifest{
		CreatedAt:     now.Unix(),
		AppVersion:    s.AppVersion(),
		DBVersion:     s.readDBVersion(ctx),
		SchemaVersion: s.readSchemaVersion(ctx),
		SizeBytes:     info.Size(),
		Kind:          kind,
		CreatedBy:     by,
		Engine:        s.engineName(),
	}
	if up != nil {
		m.UpgradeFromSchema, m.UpgradeToSchema = up.FromSchema, up.ToSchema
		m.UpgradeFromApp, m.UpgradeToApp = up.FromApp, up.ToApp
	}
	if err := writeManifest(filepath.Join(dir, manifestFileName), m); err != nil {
		return nil, fmt.Errorf("write manifest: %w", err)
	}
	committed = true
	return backupFromDir(dir, name), nil
}

// pgDump dumps one database (compressed, --clean --if-exists) to file.
func (s *Backups) pgDump(ctx context.Context, dbName, file string) error {
	// Resolve pg_dump: PATH -> bundled-next-to-justmart-binary -> cached
	// download -> (Windows + autoFetch) auto-download EDB binaries -> error.
	pgDumpPath, err := resolvePgDump(ctx, s.pgToolsDir, s.autoFetchPgDump)
	if err != nil {
		slog.Warn("backup: pg_dump not found", "error", err)
		return backupErr(connect.CodeFailedPrecondition, "backup.pg_dump_missing", &backupifacev1.BackupServiceErr{
			Error: &backupifacev1.BackupServiceErr_PgDumpMissing{PgDumpMissing: &backupifacev1.PgDumpMissingErr{}},
		})
	}
	db := s.cfg.Database
	cmd := exec.CommandContext(ctx, pgDumpPath,
		"--host="+db.Host,
		"--port="+strconv.Itoa(db.Port),
		"--username="+db.User,
		"--dbname="+dbName,
		"--no-password",
		"--clean",
		"--if-exists",
		"--compress=6",
		"--file="+file,
	)
	cmd.Env = append(os.Environ(), "PGPASSWORD="+db.Password)
	stderr := &strings.Builder{}
	cmd.Stderr = stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = err.Error()
		}
		return fmt.Errorf("pg_dump: %s", msg)
	}
	return nil
}

// unstampedVersion is the manifest's app version when the server never told
// the service its build label (tests, tools): the same word cmd/server's
// unstamped build reports.
const unstampedVersion = "dev"

// SetAppVersion records the running binary's release label ("v2.0.0", the one
// Pengaturan ▸ Pembaruan shows) so every backup's manifest names the build that
// made it. The server wires it from its link-time version; empty keeps "dev".
func (s *Backups) SetAppVersion(v string) {
	if v != "" {
		s.appVersion = v
	}
}

// AppVersion is the label written into new manifests (informational; a
// restore checks the schema version, not this).
func (s *Backups) AppVersion() string {
	if s.appVersion == "" {
		return unstampedVersion
	}
	return s.appVersion
}
