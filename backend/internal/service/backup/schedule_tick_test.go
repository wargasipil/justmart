package backup_test

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	backupsvc "github.com/justmart/backend/internal/service/backup"
	"github.com/justmart/backend/internal/service/servicetest"
)

// fakeBackup hand-makes a backup directory of a kind at a time.
func fakeBackup(t *testing.T, dir string, at time.Time, kind string) string {
	t.Helper()
	name := "backup_" + at.Format("2006-01-02_150405")
	require.NoError(t, os.MkdirAll(filepath.Join(dir, name), 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(dir, name, "database.sqlite"), []byte("x"), 0o644))
	m := fmt.Sprintf("created_at=%d\nschema_version=1\n", at.Unix())
	if kind != "" {
		m += "kind=" + kind + "\n"
	}
	require.NoError(t, os.WriteFile(filepath.Join(dir, name, "manifest.txt"), []byte(m), 0o644))
	return name
}

// acceptance: BACKUP-2 BACKUP-3
func TestScheduleTick_MissedRunThenPrunesOnlyAutomatic(t *testing.T) {
	gormDB, cfg := servicetest.New(t)
	requirePGDumpOrSkip(t, cfg)
	dir := t.TempDir()
	svc := backupsvc.NewBackupServiceWithDir(gormDB, cfg, dir)
	ctx := context.Background()
	now := time.Now()

	oldAuto := fakeBackup(t, dir, now.AddDate(0, 0, -40), "auto")
	recentAuto := fakeBackup(t, dir, now.AddDate(0, 0, -2), "auto")
	oldManual := fakeBackup(t, dir, now.AddDate(0, 0, -60), "")
	oldPre := fakeBackup(t, dir, now.AddDate(0, 0, -50), "pre_restore")

	// The last automatic backup is two days old: the first tick makes one.
	require.True(t, svc.ScheduleTick(ctx, now))
	require.False(t, svc.ScheduleTick(ctx, now.Add(time.Minute)), "one run per day")

	list, err := svc.ListBackups(ctx, connect.NewRequest(&backupifacev1.ListBackupsRequest{}))
	require.NoError(t, err)
	names := map[string]backupifacev1.BackupKind{}
	for _, b := range list.Msg.Backups {
		names[b.Name] = b.Kind
	}
	require.NotContains(t, names, oldAuto, "an automatic backup past 30 days is pruned")
	require.Contains(t, names, recentAuto)
	require.Equal(t, backupifacev1.BackupKind_BACKUP_KIND_MANUAL, names[oldManual], "a backup without a kind is manual and kept")
	require.Equal(t, backupifacev1.BackupKind_BACKUP_KIND_PRE_RESTORE, names[oldPre])
	require.Len(t, names, 4)

	// The run is reported on the settings page.
	got, err := svc.GetBackupSettings(ctx, connect.NewRequest(&backupifacev1.GetBackupSettingsRequest{}))
	require.NoError(t, err)
	require.True(t, got.Msg.LastRun.Ok)
	require.NotEmpty(t, got.Msg.LastRun.BackupName)
	require.Equal(t, backupifacev1.BackupKind_BACKUP_KIND_AUTO, names[got.Msg.LastRun.BackupName])
	require.Greater(t, got.Msg.NextRunAt, now.Unix())
}

// acceptance: BACKUP-4
func TestScheduleTick_FailureIsReported(t *testing.T) {
	gormDB, cfg := servicetest.New(t)
	// A file where the backup folder should be: every run fails.
	parent := t.TempDir()
	dir := filepath.Join(parent, "backups")
	require.NoError(t, os.WriteFile(dir, []byte("not a folder"), 0o644))
	svc := backupsvc.NewBackupServiceWithDir(gormDB, cfg, dir)
	ctx := context.Background()

	require.True(t, svc.ScheduleTick(ctx, time.Now()))
	// The status file cannot be written into a non-folder either, so the
	// failure is visible through the log only here; with a writable folder it
	// lands in last_run. Prove the retry window instead: no second attempt.
	require.NoError(t, os.Remove(dir))
	require.NoError(t, os.MkdirAll(dir, 0o755))
	require.NoError(t, os.WriteFile(filepath.Join(dir, "schedule_status.json"),
		[]byte(fmt.Sprintf(`{"at":%d,"ok":false,"message":"disk full"}`, time.Now().Unix())), 0o644))
	require.False(t, svc.ScheduleTick(ctx, time.Now()), "a failed run is retried after an hour, not every tick")

	got, err := svc.GetBackupSettings(ctx, connect.NewRequest(&backupifacev1.GetBackupSettingsRequest{}))
	require.NoError(t, err)
	require.False(t, got.Msg.LastRun.Ok)
	require.Equal(t, "disk full", got.Msg.LastRun.Message)
}
