package upgrade

import (
	"context"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/config"
)

// RunWithMigrate is Run with the goose run replaced: the upgrade tests stop a
// database part-way (as a power cut would) by migrating some of it and then
// ending the goroutine with runtime.Goexit, which skips everything Run would
// have done after the migrations.
func RunWithMigrate(ctx context.Context, gormDB *gorm.DB, cfg *config.Config, opt Options, migrate func(context.Context) error) error {
	opt.migrate = migrate
	return Run(ctx, gormDB, cfg, opt)
}

// MarkerPath is where Run keeps its upgrade-in-progress marker.
func MarkerPath(cfg *config.Config, backupDir string) string {
	return markerPaths(cfg, backupDir).marker
}

// FailurePath is where Run records an upgrade that failed and was undone.
func FailurePath(cfg *config.Config, backupDir string) string {
	return markerPaths(cfg, backupDir).failed
}
