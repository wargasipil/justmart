package backup_test

import (
	"bytes"
	"context"
	"os"
	"path/filepath"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/service/servicetest"
)

// acceptance: BACKUP-9
func TestDownloadThenUploadBackup(t *testing.T) {
	gormDB, cfg := restoreEnv(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	svc, _, dir := restoreService(t, gormDB, cfg)

	addCustomers(t, gormDB, "Bu Ani")
	before := snapshot(t, gormDB)
	name := createBackup(t, ctx, svc)

	dl, err := svc.DownloadBackup(ctx, connect.NewRequest(&backupifacev1.DownloadBackupRequest{Name: name}))
	require.NoError(t, err)
	onDisk, err := os.ReadFile(filepath.Join(dir, name, dumpFileName(cfg)))
	require.NoError(t, err)
	require.True(t, bytes.Equal(onDisk, dl.Msg.Content))
	require.Regexp(t, `^justmart_\d{4}-\d{2}-\d{2}_\d{6}\.(sqlite|sql\.gz)$`, dl.Msg.FileName)

	// Take the file to another install: here, upload it back and restore it.
	require.NoError(t, os.RemoveAll(filepath.Join(dir, name)))
	addCustomers(t, gormDB, "after the download")
	up, err := svc.UploadBackup(ctx, connect.NewRequest(&backupifacev1.UploadBackupRequest{FileName: dl.Msg.FileName, Content: dl.Msg.Content}))
	require.NoError(t, err)
	require.Equal(t, backupifacev1.BackupKind_BACKUP_KIND_UPLOAD, up.Msg.Backup.Kind)
	require.Positive(t, up.Msg.Backup.SchemaVersion)

	_, err = svc.RestoreBackup(ctx, connect.NewRequest(&backupifacev1.RestoreBackupRequest{Name: up.Msg.Backup.Name, Confirm: "Apotek Sehat"}))
	require.NoError(t, err)
	require.Equal(t, before, snapshot(t, gormDB))
}

// acceptance: BACKUP-10
func TestUploadBackup_RefusesWrongFiles(t *testing.T) {
	gormDB, cfg := servicetest.New(t)
	ownerID := servicetest.EnsureOwner(t, gormDB, cfg)
	ctx := servicetest.OwnerCtx(context.Background(), ownerID)
	svc, _, dir := restoreService(t, gormDB, cfg)

	upload := func(content []byte) error {
		_, err := svc.UploadBackup(ctx, connect.NewRequest(&backupifacev1.UploadBackupRequest{FileName: "x", Content: content}))
		return err
	}
	if cfg.Database.IsSQLite() {
		// A Postgres dump on a SQLite shop.
		require.Equal(t, "backup.engine_mismatch", tokenOf(t, upload([]byte("-- PostgreSQL database dump\n"))))
		// A file with the SQLite header but nothing readable behind it.
		require.Equal(t, "backup.invalid_file", tokenOf(t, upload(append([]byte("SQLite format 3\x00"), make([]byte, 200)...))))
	} else {
		require.Equal(t, "backup.engine_mismatch", tokenOf(t, upload(append([]byte("SQLite format 3\x00"), make([]byte, 200)...))))
		require.Equal(t, "backup.invalid_file", tokenOf(t, upload([]byte("hello, not a dump"))))
	}
	require.Equal(t, "backup.invalid_file", tokenOf(t, upload(nil)))

	entries, err := os.ReadDir(dir)
	require.NoError(t, err)
	require.Empty(t, entries, "a refused upload leaves nothing behind")
}

func TestDownloadBackup_Unknown(t *testing.T) {
	gormDB, cfg := servicetest.New(t)
	svc, _, _ := restoreService(t, gormDB, cfg)
	_, err := svc.DownloadBackup(context.Background(), connect.NewRequest(&backupifacev1.DownloadBackupRequest{Name: "backup_2020-01-01_000000"}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
}

func TestGetRestoreStatus_IdleWhenNothingRuns(t *testing.T) {
	gormDB, cfg := servicetest.New(t)
	svc, _, _ := restoreService(t, gormDB, cfg)
	st, err := svc.GetRestoreStatus(context.Background(), connect.NewRequest(&backupifacev1.GetRestoreStatusRequest{}))
	require.NoError(t, err)
	require.False(t, st.Msg.Active)
	require.Zero(t, st.Msg.StartedAt)
}
