package backup

import (
	"context"

	"connectrpc.com/connect"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// SetBackupSchedule saves the schedule. Time is "HH:MM"; keep_days 1..365.
func (s *Backups) SetBackupSchedule(
	ctx context.Context,
	req *connect.Request[backupifacev1.SetBackupScheduleRequest],
) (*connect.Response[backupifacev1.SetBackupScheduleResponse], error) {
	in := req.Msg.Schedule
	if in == nil {
		return nil, common.TokenError(connect.CodeInvalidArgument, "backup.time_invalid")
	}
	if _, _, ok := common.ParseBackupTime(in.Time); !ok {
		return nil, common.TokenError(connect.CodeInvalidArgument, "backup.time_invalid")
	}
	if in.KeepDays < 1 || in.KeepDays > common.MaxBackupKeepDays {
		return nil, common.TokenError(connect.CodeInvalidArgument, "backup.keep_days_invalid")
	}
	sch := common.BackupSchedule{Enabled: in.Enabled, Time: in.Time, KeepDays: in.KeepDays}
	if err := common.SetBackupSchedule(ctx, s.db, sch); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&backupifacev1.SetBackupScheduleResponse{Schedule: scheduleToProto(sch)}), nil
}

func scheduleToProto(s common.BackupSchedule) *backupifacev1.BackupSchedule {
	return &backupifacev1.BackupSchedule{Enabled: s.Enabled, Time: s.Time, KeepDays: s.KeepDays}
}
