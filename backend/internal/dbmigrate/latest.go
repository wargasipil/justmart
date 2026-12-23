package dbmigrate

import (
	"io/fs"
	"strconv"
	"strings"

	"github.com/justmart/backend/migrations"
)

// LatestVersion is the newest migration version this binary carries for the
// driver ("postgres" or "sqlite") — the schema a fully migrated database is at.
// A restore refuses a backup whose schema is newer: this app could not run on
// it, and migrations only go forward. The two Go migrations (00040, 00052) are
// older than the newest .sql file, so the embedded .sql names are enough.
func LatestVersion(driver string) int64 {
	return LatestVersionFS(migrations.FS(driver))
}

// LatestVersionFS is LatestVersion for a given migration set.
func LatestVersionFS(fsys fs.FS) int64 {
	entries, err := fs.ReadDir(fsys, ".")
	if err != nil {
		return 0
	}
	var max int64
	for _, e := range entries {
		name := e.Name()
		if !strings.HasSuffix(name, ".sql") {
			continue
		}
		num, _, ok := strings.Cut(name, "_")
		if !ok {
			continue
		}
		if v, perr := strconv.ParseInt(num, 10, 64); perr == nil && v > max {
			max = v
		}
	}
	return max
}
