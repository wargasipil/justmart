package table

import (
	"context"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// SetTableSettings stores "Meja lama terbuka": after how many minutes an
// open table's card turns amber (10..720; table.too_long_invalid). Owner.
func (s *TableService) SetTableSettings(
	ctx context.Context,
	req *connect.Request[posifacev1.SetTableSettingsRequest],
) (*connect.Response[posifacev1.SetTableSettingsResponse], error) {
	m := req.Msg.OpenTooLongMinutes
	if m < common.MinTableTooLongMin || m > common.MaxTableTooLongMin {
		return nil, errRange("table.too_long_invalid", "minutes", int64(common.MinTableTooLongMin), int64(common.MaxTableTooLongMin))
	}
	if err := common.SetTableTooLongMin(ctx, s.db, m); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&posifacev1.SetTableSettingsResponse{OpenTooLongMinutes: m}), nil
}
