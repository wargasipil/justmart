package finance

import (
	"context"

	"connectrpc.com/connect"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// GetAccountsSummary totals the accounts ListAccounts would list with the same
// filters (all pages).
func (s *FinanceService) GetAccountsSummary(
	ctx context.Context,
	req *connect.Request[financeifacev1.GetAccountsSummaryRequest],
) (*connect.Response[financeifacev1.GetAccountsSummaryResponse], error) {
	db := s.db.WithContext(ctx)
	filters := accountFilters(db, req.Msg.Query, req.Msg.Type, req.Msg.IncludeArchived)
	var rows []struct {
		Type      string
		Balance   int64
		Count     int64
		BelowZero int64
	}
	if err := filters(db.Model(&model.FinancialAccount{})).
		Select("type, COALESCE(SUM(balance), 0) AS balance, COUNT(*) AS count, " +
			"COALESCE(SUM(CASE WHEN balance < 0 THEN 1 ELSE 0 END), 0) AS below_zero").
		Group("type").Scan(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	out := &financeifacev1.GetAccountsSummaryResponse{}
	for _, r := range rows {
		out.TotalBalance += r.Balance
		out.AccountCount += int32(r.Count)
		out.BelowZeroCount += int32(r.BelowZero)
		switch r.Type {
		case typeCash:
			out.CashBalance += r.Balance
		case typeBank:
			out.BankBalance += r.Balance
		case typeEwallet:
			out.EwalletBalance += r.Balance
		}
	}
	return connect.NewResponse(out), nil
}
