package update

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// FailedName is what the binary of a release whose database upgrade failed is
// renamed to when the previous release is put back in its place.
const FailedName = "justmart.exe.failed"

// RollbackEnv is set for the previous release started by
// RollbackAfterFailedUpgrade, so a rollback never starts a second one (e.g.
// when the kept backup turns out to be the same release).
const RollbackEnv = "JUSTMART_UPGRADE_ROLLED_BACK"

// ErrNoRollback: nothing to roll back to (no previous version kept next to the
// binary, or this process is itself a rollback).
var ErrNoRollback = errors.New("no previous version to roll back to")

// RollbackAfterFailedUpgrade puts the previous release back as the binary a
// launcher starts, after this release's database upgrade failed and its data
// was restored (internal/upgrade, exit code 3). The portable layout keeps the
// previous release as justmart.exe.bak (the launcher's update swap, see
// BackupName); this renames the running binary to justmart.exe.failed (a
// running exe cannot be overwritten on Windows, but it can be renamed) and
// copies the backup in as justmart.exe. Returns the path of the restored
// binary, for the caller to start in its place.
//
// The installed (service) flavor and Docker keep no previous binary: there it
// returns ErrNoRollback and the data restore alone applies.
func RollbackAfterFailedUpgrade(exePath string) (string, error) {
	if os.Getenv(RollbackEnv) != "" {
		return "", ErrNoRollback
	}
	dir := filepath.Dir(exePath)
	bak := filepath.Join(dir, BackupName)
	if _, err := os.Stat(bak); err != nil {
		return "", ErrNoRollback
	}
	if !strings.EqualFold(filepath.Base(exePath), "justmart.exe") && !strings.EqualFold(filepath.Base(exePath), "justmart") {
		// Not the launcher's layout (a dev build, a renamed copy): leave it.
		return "", ErrNoRollback
	}
	applyMu.Lock()
	defer applyMu.Unlock()

	failed := filepath.Join(dir, FailedName)
	_ = os.Remove(failed)
	if err := os.Rename(exePath, failed); err != nil {
		return "", fmt.Errorf("move the failed release aside: %w", err)
	}
	if err := copyFile(bak, exePath); err != nil {
		// Put the failed release back so the folder still has a justmart.exe.
		_ = os.Rename(failed, exePath)
		return "", fmt.Errorf("put the previous release back: %w", err)
	}
	// A staged update of the failed release would swap it straight back in.
	_ = os.Remove(filepath.Join(dir, StagedName))
	return exePath, nil
}
