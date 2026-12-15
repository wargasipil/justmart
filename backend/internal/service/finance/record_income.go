package finance

import (
	"context"

	"connectrpc.com/connect"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
)

// RecordIncome ("Catat pemasukan") posts other income into an account: an
// INCOME entry carrying an INCOME category and an optional counterparty.
func (s *FinanceService) RecordIncome(
	ctx context.Context,
	req *connect.Request[financeifacev1.RecordIncomeRequest],
) (*connect.Response[financeifacev1.RecordIncomeResponse], error) {
	m := req.Msg
	e, err := s.recordCategorized(ctx, categorized{
		accountID: m.AccountId, categoryID: m.CategoryId, note: m.Note, counterparty: m.Counterparty,
		amount: m.Amount, occurredOn: m.OccurredOn, kind: kindIncome,
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&financeifacev1.RecordIncomeResponse{Entry: e}), nil
}
