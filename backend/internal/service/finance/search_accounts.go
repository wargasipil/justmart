package finance

import (
	"context"

	"connectrpc.com/connect"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// SearchAccounts backs the account pickers (SearchableSelect loadOptions):
// top matches by name / provider / number, active only unless asked.
func (s *FinanceService) SearchAccounts(
	ctx context.Context,
	req *connect.Request[financeifacev1.SearchAccountsRequest],
) (*connect.Response[financeifacev1.SearchAccountsResponse], error) {
	db := s.db.WithContext(ctx)
	limit := int(req.Msg.Limit)
	if limit <= 0 || limit > 50 {
		limit = 20
	}
	filters := accountFilters(db, req.Msg.Query, financeifacev1.AccountType_ACCOUNT_TYPE_UNSPECIFIED, req.Msg.IncludeArchived)
	var rows []model.FinancialAccount
	if err := filters(db.Model(&model.FinancialAccount{})).
		Order("CASE type WHEN 'CASH' THEN 0 WHEN 'BANK' THEN 1 ELSE 2 END, name, id").
		Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&financeifacev1.SearchAccountsResponse{Accounts: s.toProtoList(db, rows)}), nil
}
