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

// RestoreAccount makes an archived account active again. Its name stayed
// reserved while archived, so there is nothing to re-check.
func (s *FinanceService) RestoreAccount(
	ctx context.Context,
	req *connect.Request[financeifacev1.RestoreAccountRequest],
) (*connect.Response[financeifacev1.RestoreAccountResponse], error) {
	var acc *model.FinancialAccount
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		acc, err = lockAccount(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		if acc.Status == statusActive {
			return nil
		}
		acc.Status, acc.UpdatedAt = statusActive, time.Now()
		return tx.Model(&model.FinancialAccount{}).Where("id = ?", acc.ID).
			Updates(map[string]any{"status": acc.Status, "updated_at": acc.UpdatedAt}).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.RestoreAccountResponse{Account: s.toProto(s.db.WithContext(ctx), acc)}), nil
}
