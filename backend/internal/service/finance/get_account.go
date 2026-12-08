package finance

import (
	"context"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
)

func (s *FinanceService) GetAccount(
	ctx context.Context,
	req *connect.Request[financeifacev1.GetAccountRequest],
) (*connect.Response[financeifacev1.GetAccountResponse], error) {
	db := s.db.WithContext(ctx)
	a, err := loadAccount(db, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&financeifacev1.GetAccountResponse{Account: s.toProto(db, a)}), nil
}

// toProto converts one account with its warehouse-use count.
func (s *FinanceService) toProto(db *gorm.DB, a *model.FinancialAccount) *financeifacev1.FinancialAccount {
	use, _ := warehouseUse(db, []string{a.ID})
	return accountToProto(a, use[a.ID])
}

// toProtoList converts a page of accounts with one batched warehouse-use query.
func (s *FinanceService) toProtoList(db *gorm.DB, rows []model.FinancialAccount) []*financeifacev1.FinancialAccount {
	ids := make([]string, len(rows))
	for i := range rows {
		ids[i] = rows[i].ID
	}
	use, _ := warehouseUse(db, ids)
	out := make([]*financeifacev1.FinancialAccount, len(rows))
	for i := range rows {
		out[i] = accountToProto(&rows[i], use[rows[i].ID])
	}
	return out
}
