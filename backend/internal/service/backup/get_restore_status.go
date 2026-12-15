package backup

import (
	"context"

	"connectrpc.com/connect"

	backupifacev1 "github.com/justmart/backend/gen/backup_iface/v1"
)

// GetRestoreStatus is public: every session polls it during a restore.
func (s *Backups) GetRestoreStatus(
	_ context.Context,
	_ *connect.Request[backupifacev1.GetRestoreStatusRequest],
) (*connect.Response[backupifacev1.GetRestoreStatusResponse], error) {
	s.restoreMu.Lock()
	st := s.restore
	s.restoreMu.Unlock()
	out := &backupifacev1.GetRestoreStatusResponse{Active: st.active, Step: st.step}
	if st.active {
		out.StartedAt = st.startedAt.Unix()
	}
	return connect.NewResponse(out), nil
}
