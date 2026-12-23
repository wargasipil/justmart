package update

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

// acceptance: UPG-7
// After a failed database upgrade the portable folder's previous release
// (justmart.exe.bak, kept by the launcher's update swap) becomes justmart.exe
// again; the failed release is kept aside as justmart.exe.failed and a staged
// copy of it is dropped so the launcher does not swap it back in.
func TestRollbackAfterFailedUpgrade(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "justmart.exe")
	write := func(name, body string) {
		require.NoError(t, os.WriteFile(filepath.Join(dir, name), []byte(body), 0o755))
	}
	read := func(name string) string {
		b, err := os.ReadFile(filepath.Join(dir, name))
		require.NoError(t, err)
		return string(b)
	}
	write("justmart.exe", "v2.0.0")
	write(BackupName, "v1.7.0")
	write(StagedName, "v2.0.0")

	got, err := RollbackAfterFailedUpgrade(exe)
	require.NoError(t, err)
	require.Equal(t, exe, got)
	require.Equal(t, "v1.7.0", read("justmart.exe"))
	require.Equal(t, "v2.0.0", read(FailedName))
	require.Equal(t, "v1.7.0", read(BackupName), "the backup stays for a later toggle")
	_, err = os.Stat(filepath.Join(dir, StagedName))
	require.ErrorIs(t, err, os.ErrNotExist)
}

func TestRollbackAfterFailedUpgrade_NothingToRollBackTo(t *testing.T) {
	dir := t.TempDir()
	exe := filepath.Join(dir, "justmart.exe")
	require.NoError(t, os.WriteFile(exe, []byte("v2.0.0"), 0o755))
	_, err := RollbackAfterFailedUpgrade(exe)
	require.ErrorIs(t, err, ErrNoRollback)

	// A process that is itself the rollback never starts another one.
	require.NoError(t, os.WriteFile(filepath.Join(dir, BackupName), []byte("v1.7.0"), 0o755))
	t.Setenv(RollbackEnv, "1")
	_, err = RollbackAfterFailedUpgrade(exe)
	require.ErrorIs(t, err, ErrNoRollback)
	b, _ := os.ReadFile(exe)
	require.Equal(t, "v2.0.0", string(b))
}
