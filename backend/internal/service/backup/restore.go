package backup

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"connectrpc.com/connect"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/dbmigrate"
	"github.com/justmart/backend/internal/service/common"
)

// restoreState is what GetRestoreStatus reports while a restore runs.
type restoreState struct {
	active    bool
	step      backupifacev1.RestoreStep
	startedAt time.Time
}

func (s *Backups) setStep(step backupifacev1.RestoreStep) {
	s.restoreMu.Lock()
	s.restore.step = step
	s.restoreMu.Unlock()
}

// drainWait bounds how long a restore waits for running requests.
const drainWait = 30 * time.Second

// defaultShopName is what the owner types when the shop has no name set
// (the frontend shows the same fallback).
const defaultShopName = "Justmart"

// restoreSupport says whether this deployment can restore in-app.
func (s *Backups) restoreSupport(ctx context.Context) *backupifacev1.RestoreSupport {
	out := &backupifacev1.RestoreSupport{Supported: true, Engine: s.engineName()}
	if out.Engine == "postgres" {
		if reason := s.restoreSupportPostgres(ctx); reason != "" {
			out.Supported, out.Reason = false, reason
		}
	}
	return out
}

// validateDump checks a backup file can be restored by this app: same engine,
// readable, schema not newer than this binary. Returns the dump path.
func (s *Backups) validateDump(dir string) (string, error) {
	dump, engine, err := dumpFile(dir)
	if err != nil {
		return "", common.TokenError(connect.CodeNotFound, "backup.not_found")
	}
	if engine != s.engineName() {
		return "", common.TokenError(connect.CodeFailedPrecondition, "backup.engine_mismatch")
	}
	ver, err := inspectDump(dump, engine)
	if err != nil {
		slog.Warn("backup file is not restorable", "path", dump, "error", err)
		return "", common.TokenError(connect.CodeInvalidArgument, "backup.invalid_file")
	}
	if ver > dbmigrate.LatestVersion(engine) {
		return "", common.TokenError(connect.CodeFailedPrecondition, "backup.too_new")
	}
	return dump, nil
}

// replaceData runs the engine's restore. SQLite migrates after the copy
// (restoreSQLite), Postgres before the swap (restorePostgres).
func (s *Backups) replaceData(ctx context.Context, dump string) error {
	s.setStep(backupifacev1.RestoreStep_RESTORE_STEP_RESTORING)
	if common.IsSQLite(s.db) {
		return s.restoreSQLite(ctx, dump)
	}
	return s.restorePostgres(ctx, dump)
}

// rollback puts the pre-restore backup back. On Postgres a failure before the
// swap never touched the live database, but restoring the pre-restore dump
// is still correct (it IS the live data) and keeps one code path.
func (s *Backups) rollback(ctx context.Context, preDump string) error {
	if preDump == "" {
		return errors.New("pre-restore backup missing")
	}
	if !common.IsSQLite(s.db) {
		// Postgres: the live database is only ever replaced by a successful
		// swap, which is the last step, so a failed restore left it untouched.
		return nil
	}
	return s.restoreSQLite(ctx, preDump)
}

// signEveryoneOut revokes every refresh token in the (restored) data and
// refuses every access token issued before now — the restored users and
// sessions are not the ones the browsers hold.
func (s *Backups) signEveryoneOut(ctx context.Context) {
	now := time.Now()
	if err := s.db.WithContext(ctx).Exec(
		`UPDATE refresh_tokens SET revoked_at = ? WHERE revoked_at IS NULL`, now).Error; err != nil {
		slog.Error("restore: revoke refresh tokens", "error", err)
	}
	// +1s: an access token's iat has second resolution, and one issued in this
	// very second (before the restore finished) must not survive.
	cut := now.Add(time.Second)
	if s.issuer != nil {
		s.issuer.SetNotBefore(cut)
	}
	if err := common.SetAuthNotBefore(ctx, s.db, cut); err != nil {
		slog.Error("restore: store sign-out cut-off", "error", err)
	}
}
