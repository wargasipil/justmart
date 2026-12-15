package finance

import (
	"context"

	"connectrpc.com/connect"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
)

// RecordExpense ("Catat pengeluaran") posts an expense out of an account: an
// EXPENSE entry (negative) carrying an EXPENSE category and an optional
// counterparty. The account may go below zero (a warning, not a refusal).
func (s *FinanceService) RecordExpense(
	ctx context.Context,
	req *connect.Request[financeifacev1.RecordExpenseRequest],
) (*connect.Response[financeifacev1.RecordExpenseResponse], error) {
	m := req.Msg
	e, err := s.recordCategorized(ctx, categorized{
		accountID: m.AccountId, categoryID: m.CategoryId, note: m.Note, counterparty: m.Counterparty,
		amount: m.Amount, occurredOn: m.OccurredOn, kind: kindExpense,
	})
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&financeifacev1.RecordExpenseResponse{Entry: e}), nil
}
