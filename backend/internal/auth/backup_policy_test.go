package auth_test

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	_ "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/auth"
)

// Backups, the schedule and restore are the Owner's alone; the one exception
// is GetRestoreStatus, public so every other session (signed in or not) can
// show "sedang memulihkan data" while a restore runs.
// acceptance: BACKUP-8
func TestBackupPolicy_OwnerOnlyStatusPublic(t *testing.T) {
	t.Parallel()
	policy := auth.BuildPolicy()
	svc := "/backup_iface.v1.BackupService/"
	owner := []string{"CreateBackup", "ListBackups", "DeleteBackup", "DownloadBackup",
		"UploadBackup", "GetBackupSettings", "SetBackupSchedule", "RestoreBackup"}
	for _, name := range owner {
		p, ok := policy[svc+name]
		require.True(t, ok, "missing %s", name)
		require.False(t, p.Public, name)
		require.ElementsMatch(t, []string{"OWNER"}, roles(p), name)
	}
	st, ok := policy[svc+"GetRestoreStatus"]
	require.True(t, ok)
	require.True(t, st.Public)

	n := 0
	for proc := range policy {
		if strings.HasPrefix(proc, svc) {
			n++
		}
	}
	require.Equal(t, len(owner)+1, n, "a new BackupService RPC must be placed in this test")
}
