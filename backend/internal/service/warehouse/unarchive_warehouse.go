package warehouse

import (
	"context"

	"connectrpc.com/connect"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
)

// UnarchiveWarehouse puts an archived warehouse back in use (Gudang's
// "Aktifkan lagi"). Already active = nothing changes. Members and the
// warehouse's accounts were never removed by archiving, so they come back
// as they were.
func (s *WarehouseService) UnarchiveWarehouse(
	ctx context.Context,
	req *connect.Request[warehouseifacev1.UnarchiveWarehouseRequest],
) (*connect.Response[warehouseifacev1.UnarchiveWarehouseResponse], error) {
	row, err := s.load(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	if !row.Active {
		if err := s.db.WithContext(ctx).Model(row).Update("active", true).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		row.Active = true
	}
	return connect.NewResponse(&warehouseifacev1.UnarchiveWarehouseResponse{Warehouse: warehouseToProto(row)}), nil
}
