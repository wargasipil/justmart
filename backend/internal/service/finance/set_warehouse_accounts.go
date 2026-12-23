package finance

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// SetWarehouseAccounts sets where a warehouse's CASH and NON_CASH sales land.
// Both are written as given; "" clears one (those sales then post nothing).
// A set account must exist and be active. It takes effect for sales completed
// after it: a sale's account is fixed when it completes.
func (s *FinanceService) SetWarehouseAccounts(
	ctx context.Context,
	req *connect.Request[financeifacev1.SetWarehouseAccountsRequest],
) (*connect.Response[financeifacev1.SetWarehouseAccountsResponse], error) {
	var w model.Warehouse
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := common.RowLock(tx).Where("id = ?", req.Msg.WarehouseId).First(&w).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errs.NotFound("finance.warehouse_not_found", "warehouse", req.Msg.WarehouseId, "")
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		for _, id := range []string{req.Msg.CashAccountId, req.Msg.NonCashAccountId} {
			if id == "" {
				continue
			}
			acc, err := loadAccount(tx, id)
			if err != nil {
				return err
			}
			if acc.Status != statusActive {
				return errArchived(acc)
			}
		}
		w.CashAccountID, w.NonCashAccountID = nullable(req.Msg.CashAccountId), nullable(req.Msg.NonCashAccountId)
		return tx.Model(&model.Warehouse{}).Where("id = ?", w.ID).Updates(map[string]any{
			"cash_account_id":     w.CashAccountID,
			"non_cash_account_id": w.NonCashAccountID,
			"updated_at":          time.Now(),
		}).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := warehouseAccountsOut(s.db.WithContext(ctx), w)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&financeifacev1.SetWarehouseAccountsResponse{Warehouse: out[0]}), nil
}
