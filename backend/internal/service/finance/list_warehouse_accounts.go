package finance

import (
	"context"

	"connectrpc.com/connect"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListWarehouseAccounts pages the warehouses with the accounts their cash and
// non-cash takings land in.
func (s *FinanceService) ListWarehouseAccounts(
	ctx context.Context,
	req *connect.Request[financeifacev1.ListWarehouseAccountsRequest],
) (*connect.Response[financeifacev1.ListWarehouseAccountsResponse], error) {
	db := s.db.WithContext(ctx)
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	var total int64
	if err := db.Model(&model.Warehouse{}).Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.Warehouse
	if err := db.Order("code, id").Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := make([]*financeifacev1.WarehouseAccounts, len(rows))
	for i := range rows {
		out[i] = warehouseAccountsToProto(&rows[i])
	}
	return connect.NewResponse(&financeifacev1.ListWarehouseAccountsResponse{Warehouses: out, Total: int32(total)}), nil
}

func warehouseAccountsToProto(w *model.Warehouse) *financeifacev1.WarehouseAccounts {
	return &financeifacev1.WarehouseAccounts{
		WarehouseId:      w.ID,
		WarehouseCode:    w.Code,
		WarehouseName:    w.Name,
		CashAccountId:    common.Deref(w.CashAccountID),
		NonCashAccountId: common.Deref(w.NonCashAccountID),
	}
}
