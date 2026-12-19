package shift

import (
	"context"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// GetShift is the shift report (Laporan shift): the stored figures plus what
// the shift took, per way of paying, its moves and what it sold. Managers
// read any warehouse's shift (the owner opens it from the bell); the till
// roles their active warehouse's.
func (s *ShiftService) GetShift(
	ctx context.Context,
	req *connect.Request[posifacev1.GetShiftRequest],
) (*connect.Response[posifacev1.GetShiftResponse], error) {
	caller, wh, err := s.callerWarehouse(ctx)
	if err != nil {
		return nil, err
	}
	tx := s.db.WithContext(ctx)
	sh, err := loadShift(tx, req.Msg.Id, false)
	if err != nil {
		return nil, err
	}
	if !mayRead(caller, wh, sh) {
		return nil, common.TokenError(connect.CodeNotFound, "shift.not_found")
	}
	out, err := toProto(tx, sh, true)
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&posifacev1.GetShiftResponse{Shift: out}), nil
}
