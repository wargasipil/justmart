package backup_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	backupsvc "github.com/justmart/backend/internal/service/backup"
	"github.com/justmart/backend/internal/service/servicetest"
)

// acceptance: BACKUP-1
func TestBackupSchedule_DefaultsThenSaved(t *testing.T) {
	gormDB, cfg := servicetest.New(t)
	svc := backupsvc.NewBackupServiceWithDir(gormDB, cfg, t.TempDir())
	ctx := context.Background()

	got, err := svc.GetBackupSettings(ctx, connect.NewRequest(&backupifacev1.GetBackupSettingsRequest{}))
	require.NoError(t, err)
	require.True(t, got.Msg.Schedule.Enabled)
	require.Equal(t, "02:00", got.Msg.Schedule.Time)
	require.Equal(t, int32(30), got.Msg.Schedule.KeepDays)
	require.Zero(t, got.Msg.LastRun.At)
	require.Positive(t, got.Msg.AppSchemaVersion)
	if cfg.Database.IsSQLite() {
		require.True(t, got.Msg.Restore.Supported)
		require.Equal(t, "sqlite", got.Msg.Restore.Engine)
	}

	_, err = svc.SetBackupSchedule(ctx, connect.NewRequest(&backupifacev1.SetBackupScheduleRequest{
		Schedule: &backupifacev1.BackupSchedule{Enabled: false, Time: "23:30", KeepDays: 7},
	}))
	require.NoError(t, err)
	got, err = svc.GetBackupSettings(ctx, connect.NewRequest(&backupifacev1.GetBackupSettingsRequest{}))
	require.NoError(t, err)
	require.False(t, got.Msg.Schedule.Enabled)
	require.Equal(t, "23:30", got.Msg.Schedule.Time)
	require.Equal(t, int32(7), got.Msg.Schedule.KeepDays)
	require.Zero(t, got.Msg.NextRunAt, "no next run while the schedule is off")
}

// acceptance: BACKUP-1
func TestSetBackupSchedule_RefusesBadValues(t *testing.T) {
	gormDB, cfg := servicetest.New(t)
	svc := backupsvc.NewBackupServiceWithDir(gormDB, cfg, t.TempDir())
	ctx := context.Background()
	for _, tc := range []struct {
		sch   *backupifacev1.BackupSchedule
		token string
	}{
		{&backupifacev1.BackupSchedule{Enabled: true, Time: "24:00", KeepDays: 30}, "backup.time_invalid"},
		{&backupifacev1.BackupSchedule{Enabled: true, Time: "2:00", KeepDays: 30}, "backup.time_invalid"},
		{&backupifacev1.BackupSchedule{Enabled: true, Time: "02:00", KeepDays: 0}, "backup.keep_days_invalid"},
		{&backupifacev1.BackupSchedule{Enabled: true, Time: "02:00", KeepDays: 366}, "backup.keep_days_invalid"},
	} {
		_, err := svc.SetBackupSchedule(ctx, connect.NewRequest(&backupifacev1.SetBackupScheduleRequest{Schedule: tc.sch}))
		require.Equal(t, tc.token, tokenOf(t, err), "%+v", tc.sch)
	}
}
