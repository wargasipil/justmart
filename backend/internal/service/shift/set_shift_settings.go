package shift

import (
	"context"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// SetShiftSettings stores "Wajib buka kasir" (owner). ON = CompleteSale
// refuses a sale with no open shift and the Kasir is blocked until a drawer
// is open; OFF = no gate.
func (s *ShiftService) SetShiftSettings(
	ctx context.Context,
	req *connect.Request[posifacev1.SetShiftSettingsRequest],
) (*connect.Response[posifacev1.SetShiftSettingsResponse], error) {
	if err := common.SetRequireShift(ctx, s.db, req.Msg.RequireShift); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&posifacev1.SetShiftSettingsResponse{RequireShift: req.Msg.RequireShift}), nil
}
