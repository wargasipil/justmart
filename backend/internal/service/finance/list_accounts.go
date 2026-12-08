package finance

import (
	"context"

	"connectrpc.com/connect"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ListAccounts pages the accounts, cash boxes first, then by name.
func (s *FinanceService) ListAccounts(
	ctx context.Context,
	req *connect.Request[financeifacev1.ListAccountsRequest],
) (*connect.Response[financeifacev1.ListAccountsResponse], error) {
	db := s.db.WithContext(ctx)
	limit, offset := common.NormPage(req.Msg.Limit, req.Msg.Offset)
	filters := accountFilters(db, req.Msg.Query, req.Msg.Type, req.Msg.IncludeArchived)

	var total int64
	if err := filters(db.Model(&model.FinancialAccount{})).Count(&total).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	var rows []model.FinancialAccount
	if err := filters(db.Model(&model.FinancialAccount{})).
		Order("CASE type WHEN 'CASH' THEN 0 WHEN 'BANK' THEN 1 ELSE 2 END, name, id").
		Offset(offset).Limit(limit).Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&financeifacev1.ListAccountsResponse{
		Accounts: s.toProtoList(db, rows),
		Total:    int32(total),
	}), nil
}
