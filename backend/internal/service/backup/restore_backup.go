package backup

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"

	"connectrpc.com/connect"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/maintenance"
	"github.com/justmart/backend/internal/service/common"
)

// RestoreBackup replaces all data with one backup. See the proto for the
// contract; the order of the steps is the safety argument:
//  1. validate the backup and the typed shop name (nothing touched yet);
//  2. close the maintenance gate and wait for running requests;
//  3. take a pre-restore backup (fails -> stop, nothing touched);
//  4. replace + migrate (each engine is all-or-nothing on its own; if the
//     data was replaced and something after it fails, the pre-restore backup
//     is put back);
//  5. revoke every refresh token and refuse every older access token.
func (s *Backups) RestoreBackup(
	ctx context.Context,
	req *connect.Request[backupifacev1.RestoreBackupRequest],
) (*connect.Response[backupifacev1.RestoreBackupResponse], error) {
	name := req.Msg.Name
	if !backupNameRe.MatchString(name) {
		return nil, common.TokenError(connect.CodeInvalidArgument, "backup.not_found")
	}
	title, err := common.GetAppTitle(ctx, s.db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if strings.TrimSpace(title) == "" {
		title = defaultShopName
	}
	if !strings.EqualFold(strings.TrimSpace(req.Msg.Confirm), strings.TrimSpace(title)) {
		return nil, common.TokenError(connect.CodeInvalidArgument, "backup.confirm_mismatch")
	}
	// An unknown backup is "not found" on every host, before the engine's
	// tool check (a PC without pg_dump/psql would otherwise answer
	// "no pg tools" for a name that does not exist).
	if _, err := os.Stat(filepath.Join(s.directory, name)); err != nil {
		return nil, common.TokenError(connect.CodeNotFound, "backup.not_found")
	}
	if sup := s.restoreSupport(ctx); !sup.Supported {
		return nil, common.TokenError(connect.CodeFailedPrecondition, sup.Reason)
	}
	dump, err := s.validateDump(filepath.Join(s.directory, name))
	if err != nil {
		return nil, err
	}
	by := s.callerName(ctx)

	// The work must finish even if the browser goes away mid-restore.
	work := context.WithoutCancel(ctx)
	if !s.runMu.TryLock() {
		return nil, common.TokenError(connect.CodeAborted, "backup.busy")
	}
	defer s.runMu.Unlock()

	s.restoreMu.Lock()
	s.restore = restoreState{active: true, step: backupifacev1.RestoreStep_RESTORE_STEP_WAITING, startedAt: time.Now()}
	s.restoreMu.Unlock()
	defer func() {
		s.restoreMu.Lock()
		s.restore = restoreState{}
		s.restoreMu.Unlock()
	}()

	if s.gate != nil {
		if err := s.gate.Close(work, drainWait); err != nil {
			if errors.Is(err, maintenance.ErrBusy) {
				return nil, common.TokenError(connect.CodeAborted, "backup.busy")
			}
			return nil, common.TokenError(connect.CodeUnavailable, "backup.requests_running")
		}
		defer s.gate.Open()
	}

	s.setStep(backupifacev1.RestoreStep_RESTORE_STEP_SAFETY_BACKUP)
	pre, err := s.createBackup(work, kindPreRestore, by, nil)
	if err != nil {
		slog.Error("restore: pre-restore backup failed; nothing was changed", "error", err)
		return nil, common.TokenError(connect.CodeInternal, "backup.safety_backup_failed")
	}
	preDump, _, _ := dumpFile(filepath.Join(s.directory, pre.Name))

	s.setStep(backupifacev1.RestoreStep_RESTORE_STEP_RESTORING)
	if err := s.replaceData(work, dump); err != nil {
		slog.Error("restore failed; putting the pre-restore backup back", "backup", name, "error", err)
		if rerr := s.rollback(work, preDump); rerr != nil {
			slog.Error("restore: ROLLBACK FAILED; restore the pre-restore backup by hand",
				"pre_restore_backup", pre.Name, "error", rerr)
			return nil, common.TokenError(connect.CodeInternal, "backup.rollback_failed")
		}
		return nil, common.TokenError(connect.CodeInternal, "backup.restore_failed")
	}

	s.setStep(backupifacev1.RestoreStep_RESTORE_STEP_SIGNING_OUT)
	s.signEveryoneOut(work)
	if s.afterRestore != nil {
		// Bootstrap owner, seeds, report tables: the same steps a boot runs, so
		// the break-glass owner from config can always sign in again.
		if err := s.afterRestore(work); err != nil {
			slog.Error("restore: boot steps on the restored data failed", "error", err)
		}
	}
	slog.Info("restore from backup done", "backup", name, "pre_restore_backup", pre.Name, "by", by)
	return connect.NewResponse(&backupifacev1.RestoreBackupResponse{PreRestoreBackup: pre.Name}), nil
}
