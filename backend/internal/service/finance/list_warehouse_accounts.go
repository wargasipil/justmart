package finance

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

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
	out, err := warehouseAccountsOut(db, rows...)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&financeifacev1.ListWarehouseAccountsResponse{Warehouses: out, Total: int32(total)}), nil
}

// warehouseAccountsOut converts warehouses with the default cash account each
// was given (default_cash.go), batch-loaded: two queries for the page.
func warehouseAccountsOut(tx *gorm.DB, rows ...model.Warehouse) ([]*financeifacev1.WarehouseAccounts, error) {
	ids := make([]string, len(rows))
	for i := range rows {
		ids[i] = rows[i].ID
	}
	made, err := defaultCashAccounts(tx, ids)
	if err != nil {
		return nil, err
	}
	accIDs := make([]string, 0, len(made))
	for _, id := range made {
		accIDs = append(accIDs, id)
	}
	accs := map[string]model.FinancialAccount{}
	if len(accIDs) > 0 {
		var list []model.FinancialAccount
		if err := tx.Select("id, name, created_at").Where("id IN ?", accIDs).Find(&list).Error; err != nil {
			return nil, err
		}
		for _, a := range list {
			accs[a.ID] = a
		}
	}
	out := make([]*financeifacev1.WarehouseAccounts, len(rows))
	for i := range rows {
		out[i] = warehouseAccountsToProto(&rows[i])
		if a, ok := accs[made[rows[i].ID]]; ok {
			out[i].DefaultCashAccountId = a.ID
			out[i].DefaultCashAccountName = a.Name
			out[i].DefaultCashAccountCreatedAt = a.CreatedAt.Unix()
		}
	}
	return out, nil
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
