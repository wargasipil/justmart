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

// UpdateAccount edits the descriptive fields. The type is fixed, and the
// balance only moves through entries.
func (s *FinanceService) UpdateAccount(
	ctx context.Context,
	req *connect.Request[financeifacev1.UpdateAccountRequest],
) (*connect.Response[financeifacev1.UpdateAccountResponse], error) {
	f := cleanFields(req.Msg.Name, req.Msg.Provider, req.Msg.AccountNumber, req.Msg.HolderName, req.Msg.Description)
	var acc *model.FinancialAccount
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var err error
		acc, err = lockAccount(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		if err := f.validate(tx, acc.Type, acc.ID); err != nil {
			return err
		}
		acc.Name, acc.Provider, acc.AccountNumber = f.name, f.provider, f.number
		acc.HolderName, acc.Description, acc.UpdatedAt = f.holder, f.description, time.Now()
		return tx.Model(&model.FinancialAccount{}).Where("id = ?", acc.ID).Updates(map[string]any{
			"name":           acc.Name,
			"provider":       acc.Provider,
			"account_number": acc.AccountNumber,
			"holder_name":    acc.HolderName,
			"description":    acc.Description,
			"updated_at":     acc.UpdatedAt,
		}).Error
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	return connect.NewResponse(&financeifacev1.UpdateAccountResponse{Account: s.toProto(s.db.WithContext(ctx), acc)}), nil
}
