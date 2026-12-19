package shift

import (
	"context"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// GetShiftSettings reads "Wajib buka kasir" (every till role: the Kasir
// decides whether to block on it).
func (s *ShiftService) GetShiftSettings(
	ctx context.Context,
	_ *connect.Request[posifacev1.GetShiftSettingsRequest],
) (*connect.Response[posifacev1.GetShiftSettingsResponse], error) {
	on, err := common.GetRequireShift(ctx, s.db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&posifacev1.GetShiftSettingsResponse{RequireShift: on}), nil
}
