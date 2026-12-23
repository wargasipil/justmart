package backup_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/service/servicetest"
)

// Typed errors (docs/errors.md, card E5): a refused restore says why with its
// data (the shop name to type, the backup that is not there), and the
// schedule's field rules carry their limits. Engine-agnostic: nothing here
// reaches pg_dump.
// acceptance: ERR-46
func TestTypedErrors_BackupRefusalsCarryData(t *testing.T) {
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	svc, _, _ := restoreService(t, gormDB, cfg)

	// The typed shop name does not match: the name to type.
	_, err := svc.RestoreBackup(ctx, connect.NewRequest(&backupifacev1.RestoreBackupRequest{Name: "backup_2020-01-01_000000", Confirm: "Toko lain"}))
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	require.Equal(t, "backup.confirm_mismatch", errs.Token(err))
	cm, ok := errs.Detail[*backupifacev1.BackupServiceErr](err)
	require.True(t, ok)
	require.Equal(t, "Apotek Sehat", cm.GetConfirmMismatch().GetExpected())

	// A backup that is not there: the shared not-found, with its name.
	_, err = svc.RestoreBackup(ctx, connect.NewRequest(&backupifacev1.RestoreBackupRequest{Name: "backup_2020-01-01_000000", Confirm: "apotek sehat"}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	nf := errs.CommonOf(err).GetNotFound()
	require.Equal(t, "backup", nf.GetEntity())
	require.Equal(t, "backup_2020-01-01_000000", nf.GetName())

	_, err = svc.DeleteBackup(ctx, connect.NewRequest(&backupifacev1.DeleteBackupRequest{Name: "../x"}))
	require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err))
	require.Equal(t, "backup.not_found", errs.Token(err))
	require.Equal(t, "backup", errs.CommonOf(err).GetNotFound().GetEntity())

	// An upload that is not a backup.
	_, err = svc.UploadBackup(ctx, connect.NewRequest(&backupifacev1.UploadBackupRequest{}))
	require.Equal(t, "backup.invalid_file", errs.Token(err))
	inv, _ := errs.Detail[*backupifacev1.BackupServiceErr](err)
	require.NotNil(t, inv.GetInvalidFile())

	// The schedule's rules.
	_, err = svc.SetBackupSchedule(ctx, connect.NewRequest(&backupifacev1.SetBackupScheduleRequest{Schedule: &backupifacev1.BackupSchedule{Enabled: true, Time: "25:00", KeepDays: 7}}))
	require.Equal(t, "backup.time_invalid", errs.Token(err))
	f := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "backup_time", f.GetField())
	require.Equal(t, "format", f.GetRule())
	_, err = svc.SetBackupSchedule(ctx, connect.NewRequest(&backupifacev1.SetBackupScheduleRequest{Schedule: &backupifacev1.BackupSchedule{Enabled: true, Time: "02:00", KeepDays: 400}}))
	f = errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "backup_keep", f.GetField())
	require.EqualValues(t, 1, f.GetMin())
	require.EqualValues(t, 365, f.GetMax())
}
