package finance

import (
	"context"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ArchiveAccount hides an account from pickers and stops manual moves into it.
// Only at a zero balance (checked under the lock), and not while a warehouse
// still sends its takings there (sales would keep posting into it).
func (s *FinanceService) ArchiveAccount(
	ctx context.Context,
	req *connect.Request[financeifacev1.ArchiveAccountRequest],
) (*connect.Response[financeifacev1.ArchiveAccountResponse], error) {
	var acc *model.FinancialAccount
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		acc, err = lockAccount(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		if acc.Status == statusArchived {
			return nil
		}
		if acc.Balance != 0 {
			return common.TokenError(connect.CodeFailedPrecondition, "finance.balance_not_zero")
		}
		use, err := warehouseUse(tx, []string{acc.ID})
		if err != nil {
			return err
		}
		if use[acc.ID] > 0 {
			return common.TokenError(connect.CodeFailedPrecondition, "finance.account_in_use")
		}
		acc.Status, acc.UpdatedAt = statusArchived, time.Now()
		return tx.Model(&model.FinancialAccount{}).Where("id = ?", acc.ID).
			Updates(map[string]any{"status": acc.Status, "updated_at": acc.UpdatedAt}).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.ArchiveAccountResponse{Account: accountToProto(acc, 0)}), nil
}
