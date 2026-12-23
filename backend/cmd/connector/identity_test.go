package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

func readIdentity(t *testing.T, path string) identity {
	t.Helper()
	b, err := os.ReadFile(path)
	require.NoError(t, err)
	var id identity
	require.NoError(t, json.Unmarshal(b, &id))
	return id
}

// A connector folder copied to another PC after its first run brings the
// other PC's connector-identity.json: that file gets a new id (so the server
// sees two devices), while the PC that made it keeps its id; an old file with
// no fingerprint is judged by its name, and kept + upgraded on its own PC.
// acceptance: PRINTER-3
func TestIdentity_CopiedFileGetsNewID(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, identityFile)

	// First run on KASIR-1: a new id with this machine's fingerprint.
	first, reason, err := loadOrCreateIdentityAt(path, "KASIR-1", "guid:aaa")
	require.NoError(t, err)
	require.Empty(t, reason, "a first run is not a re-mint")
	require.NotEmpty(t, first.ID)
	require.Equal(t, "guid:aaa", readIdentity(t, path).Machine)

	// Same PC again: same id.
	again, reason, err := loadOrCreateIdentityAt(path, "KASIR-1", "guid:aaa")
	require.NoError(t, err)
	require.Empty(t, reason)
	require.Equal(t, first.ID, again.ID)

	// Same PC renamed (MachineGuid unchanged): same id, new name.
	renamed, reason, err := loadOrCreateIdentityAt(path, "KASIR-UTAMA", "guid:aaa")
	require.NoError(t, err)
	require.Empty(t, reason)
	require.Equal(t, first.ID, renamed.ID)
	require.Equal(t, "KASIR-UTAMA", readIdentity(t, path).Name)

	// The folder copied to KASIR-2: a new id, written back to the file.
	copied, reason, err := loadOrCreateIdentityAt(path, "KASIR-2", "guid:bbb")
	require.NoError(t, err)
	require.Contains(t, reason, "another computer")
	require.NotEqual(t, first.ID, copied.ID)
	require.Equal(t, "KASIR-2", copied.Name)
	onDisk := readIdentity(t, path)
	require.Equal(t, copied.ID, onDisk.ID)
	require.Equal(t, "guid:bbb", onDisk.Machine)
	// ... and it is stable on KASIR-2 from then on.
	stable, _, err := loadOrCreateIdentityAt(path, "KASIR-2", "guid:bbb")
	require.NoError(t, err)
	require.Equal(t, copied.ID, stable.ID)
}

// acceptance: PRINTER-3
func TestIdentity_OldFileFormat(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, identityFile)
	old := `{"id":"11111111-1111-1111-1111-111111111111","name":"KASIR-1"}`

	// On the PC that made it (same hostname, any case): kept, fingerprint added.
	require.NoError(t, os.WriteFile(path, []byte(old), 0o600))
	kept, reason, err := loadOrCreateIdentityAt(path, "kasir-1", "guid:aaa")
	require.NoError(t, err)
	require.Empty(t, reason)
	require.Equal(t, "11111111-1111-1111-1111-111111111111", kept.ID)
	require.Equal(t, "guid:aaa", readIdentity(t, path).Machine)

	// Copied to another PC: a new id.
	require.NoError(t, os.WriteFile(path, []byte(old), 0o600))
	other, reason, err := loadOrCreateIdentityAt(path, "KASIR-2", "guid:bbb")
	require.NoError(t, err)
	require.Contains(t, reason, "KASIR-1")
	require.NotEqual(t, "11111111-1111-1111-1111-111111111111", other.ID)

	// A broken file: a new id, never a crash.
	require.NoError(t, os.WriteFile(path, []byte("{not json"), 0o600))
	fresh, reason, err := loadOrCreateIdentityAt(path, "KASIR-1", "guid:aaa")
	require.NoError(t, err)
	require.NotEmpty(t, reason)
	require.NotEmpty(t, fresh.ID)
}
