package backup_test

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
)

func tokenOf(t *testing.T, err error) string {
	t.Helper()
	var ce *connect.Error
	require.True(t, errors.As(err, &ce), "want a connect error, got %v", err)
	return ce.Message()
}

func createBackup(t *testing.T, ctx context.Context, svc interface {
	CreateBackup(context.Context, *connect.Request[backupifacev1.CreateBackupRequest]) (*connect.Response[backupifacev1.CreateBackupResponse], error)
}) string {
	t.Helper()
	res, err := svc.CreateBackup(ctx, connect.NewRequest(&backupifacev1.CreateBackupRequest{}))
	require.NoError(t, err)
	return res.Msg.Backup.Name
}

// acceptance: BACKUP-5
func TestRestoreBackup_RoundTrip(t *testing.T) {
	// No t.Parallel: pg_dump dumps the WHOLE test database — see engine_test.go.
	gormDB, cfg := restoreEnv(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	svc, issuer, dir := restoreService(t, gormDB, cfg)

	addCustomers(t, gormDB, "Bu Ani", "Pak Budi")
	before := snapshot(t, gormDB)
	name := createBackup(t, ctx, svc)

	// A session that exists before the restore.
	refresh := &auth.RefreshIssuer{DB: gormDB, TTL: time.Hour}
	_, _, err := refresh.Mint(ctx, ownerID, nil, nil, "test")
	require.NoError(t, err)
	oldAccess, _, err := issuer.Issue(ownerID, "OWNER")
	require.NoError(t, err)

	// The shop keeps working after the backup: a new customer, one removed.
	addCustomers(t, gormDB, "Mbak Citra")
	require.NoError(t, gormDB.Where("name = ?", "Bu Ani").Delete(&model.Customer{}).Error)
	require.NotEqual(t, before, snapshot(t, gormDB))

	// A wrong shop name changes nothing.
	_, err = svc.RestoreBackup(ctx, connect.NewRequest(&backupifacev1.RestoreBackupRequest{Name: name, Confirm: "Apotek Lain"}))
	require.Equal(t, "backup.confirm_mismatch", tokenOf(t, err))

	res, err := svc.RestoreBackup(ctx, connect.NewRequest(&backupifacev1.RestoreBackupRequest{Name: name, Confirm: "  apotek sehat "}))
	require.NoError(t, err)
	require.NotEmpty(t, res.Msg.PreRestoreBackup)

	// Data is exactly what the backup held.
	require.Equal(t, before, snapshot(t, gormDB))

	// The pre-restore backup is listed as such and holds the data as it was.
	list, err := svc.ListBackups(ctx, connect.NewRequest(&backupifacev1.ListBackupsRequest{}))
	require.NoError(t, err)
	kinds := map[string]backupifacev1.BackupKind{}
	for _, b := range list.Msg.Backups {
		kinds[b.Name] = b.Kind
	}
	require.Equal(t, backupifacev1.BackupKind_BACKUP_KIND_PRE_RESTORE, kinds[res.Msg.PreRestoreBackup])
	require.Equal(t, backupifacev1.BackupKind_BACKUP_KIND_MANUAL, kinds[name])
	require.DirExists(t, filepath.Join(dir, res.Msg.PreRestoreBackup))

	// Every session is signed out: refresh tokens revoked, old access refused.
	var live int64
	require.NoError(t, gormDB.Model(&model.RefreshToken{}).Where("revoked_at IS NULL").Count(&live).Error)
	require.Zero(t, live)
	_, err = issuer.Parse(oldAccess)
	require.ErrorIs(t, err, auth.ErrTokenRevoked)

	// The restored database is at this app's schema and keeps working.
	st, err := svc.GetRestoreStatus(context.Background(), connect.NewRequest(&backupifacev1.GetRestoreStatusRequest{}))
	require.NoError(t, err)
	require.False(t, st.Msg.Active)
	addCustomers(t, gormDB, "after restore")
}

// acceptance: BACKUP-6
func TestRestoreBackup_NewerSchemaRefused(t *testing.T) {
	gormDB, cfg := restoreEnv(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	svc, _, _ := restoreService(t, gormDB, cfg)

	// A backup made by a NEWER app: one more migration than this binary knows.
	require.NoError(t, gormDB.Exec(`INSERT INTO goose_db_version (version_id, is_applied) VALUES (?, ?)`, 99999, true).Error)
	name := createBackup(t, ctx, svc)
	require.NoError(t, gormDB.Exec(`DELETE FROM goose_db_version WHERE version_id = 99999`).Error)
	addCustomers(t, gormDB, "kept")
	before := snapshot(t, gormDB)

	_, err := svc.RestoreBackup(ctx, connect.NewRequest(&backupifacev1.RestoreBackupRequest{Name: name, Confirm: "Apotek Sehat"}))
	require.Equal(t, "backup.too_new", tokenOf(t, err))
	tn, ok := errs.Detail[*backupifacev1.BackupServiceErr](err)
	require.True(t, ok)
	require.Equal(t, name, tn.GetTooNew().GetName())
	require.EqualValues(t, 99999, tn.GetTooNew().GetBackupSchema())
	require.Less(t, tn.GetTooNew().GetServerSchema(), int64(99999))
	require.Equal(t, before, snapshot(t, gormDB))

	list, err := svc.ListBackups(ctx, connect.NewRequest(&backupifacev1.ListBackupsRequest{}))
	require.NoError(t, err)
	require.Len(t, list.Msg.Backups, 1, "a refused restore takes no pre-restore backup")
}

// acceptance: BACKUP-7
func TestRestoreBackup_FailureRollsBack(t *testing.T) {
	gormDB, cfg := restoreEnv(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	svc, _, _ := restoreService(t, gormDB, cfg)

	// A backup whose upgrade fails: it claims the newest migration was never
	// applied, but already holds that migration's tables, so re-running it
	// breaks — after (SQLite) or before (Postgres) the data was replaced.
	var latest int64
	require.NoError(t, gormDB.Raw(`SELECT MAX(version_id) FROM goose_db_version`).Scan(&latest).Error)
	require.NoError(t, gormDB.Exec(`DELETE FROM goose_db_version WHERE version_id = ?`, latest).Error)
	addCustomers(t, gormDB, "in the broken backup")
	name := createBackup(t, ctx, svc)
	require.NoError(t, gormDB.Exec(`INSERT INTO goose_db_version (version_id, is_applied) VALUES (?, ?)`, latest, true).Error)
	require.NoError(t, gormDB.Where("name = ?", "in the broken backup").Delete(&model.Customer{}).Error)
	addCustomers(t, gormDB, "today")
	before := snapshot(t, gormDB)

	_, err := svc.RestoreBackup(ctx, connect.NewRequest(&backupifacev1.RestoreBackupRequest{Name: name, Confirm: "Apotek Sehat"}))
	require.Equal(t, "backup.restore_failed", tokenOf(t, err))
	rf, ok := errs.Detail[*backupifacev1.BackupServiceErr](err)
	require.True(t, ok, "the owner is told which restore failed, not a reference")
	require.Equal(t, name, rf.GetRestoreFailed().GetName())

	// The data is as it was, at this app's schema, and writable.
	require.Equal(t, before, snapshot(t, gormDB))
	var v sql.NullInt64
	require.NoError(t, gormDB.Raw(`SELECT MAX(version_id) FROM goose_db_version WHERE is_applied`).Scan(&v).Error)
	require.Equal(t, latest, v.Int64)
	addCustomers(t, gormDB, "after the failed restore")
}

func TestRestoreBackup_UnknownBackup(t *testing.T) {
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	svc, _, _ := restoreService(t, gormDB, cfg)
	_, err := svc.RestoreBackup(ctx, connect.NewRequest(&backupifacev1.RestoreBackupRequest{Name: "backup_2020-01-01_000000", Confirm: "Apotek Sehat"}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	_, err = svc.RestoreBackup(ctx, connect.NewRequest(&backupifacev1.RestoreBackupRequest{Name: "../x", Confirm: "Apotek Sehat"}))
	require.Equal(t, "backup.not_found", tokenOf(t, err))
}
