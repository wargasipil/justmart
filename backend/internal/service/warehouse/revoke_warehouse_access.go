package warehouse

import (
	"context"

	"connectrpc.com/connect"

	warehouseifacev1 "github.com/justmart/backend/gen/warehouse_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (s *WarehouseService) RevokeWarehouseAccess(
	ctx context.Context,
	req *connect.Request[warehouseifacev1.RevokeWarehouseAccessRequest],
) (*connect.Response[warehouseifacev1.RevokeWarehouseAccessResponse], error) {
	res := s.db.WithContext(ctx).Where("user_id = ? AND warehouse_id = ?",
		req.Msg.UserId, req.Msg.WarehouseId).Delete(&model.UserWarehouse{})
	if res.Error != nil {
		return nil, connect.NewError(connect.CodeInternal, res.Error)
	}
	if res.RowsAffected == 0 {
		return nil, errs.NotFound("warehouse.access_not_found", "warehouse_access", req.Msg.WarehouseId, common.WarehouseNameOf(s.db.WithContext(ctx), req.Msg.WarehouseId))
	}
	return connect.NewResponse(&warehouseifacev1.RevokeWarehouseAccessResponse{}), nil
}
