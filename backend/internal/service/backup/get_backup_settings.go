package backup

import (
	"context"
	"time"

	"connectrpc.com/connect"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/dbmigrate"
	"github.com/justmart/backend/internal/service/common"
)

// GetBackupSettings is everything the Cadangan page shows besides the list.
func (s *Backups) GetBackupSettings(
	ctx context.Context,
	_ *connect.Request[backupifacev1.GetBackupSettingsRequest],
) (*connect.Response[backupifacev1.GetBackupSettingsResponse], error) {
	sch, err := common.GetBackupSchedule(ctx, s.db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	st := s.readStatus()
	out := &backupifacev1.GetBackupSettingsResponse{
		Schedule:         scheduleToProto(sch),
		LastRun:          runToProto(st),
		Restore:          s.restoreSupport(ctx),
		AppSchemaVersion: int32(dbmigrate.LatestVersion(s.engineName())),
	}
	if next := nextRun(time.Now(), sch, lastAutoOf(s.scan()), lastFailureOf(st)); !next.IsZero() {
		out.NextRunAt = next.Unix()
	}
	return connect.NewResponse(out), nil
}
