package finance

import (
	"context"

	"connectrpc.com/connect"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ResolveAccounts returns minimal refs for ids a page shows (archived
// included), for the resolve-by-IDs name maps.
func (s *FinanceService) ResolveAccounts(
	ctx context.Context,
	req *connect.Request[financeifacev1.ResolveAccountsRequest],
) (*connect.Response[financeifacev1.ResolveAccountsResponse], error) {
	ids := common.DedupeIDs(req.Msg.Ids)
	out := &financeifacev1.ResolveAccountsResponse{}
	if len(ids) == 0 {
		return connect.NewResponse(out), nil
	}
	var rows []model.FinancialAccount
	if err := s.db.WithContext(ctx).Select("id, name, type, status").
		Where("id IN ?", ids).Order("name, id").Find(&rows).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	for _, r := range rows {
		out.Accounts = append(out.Accounts, &financeifacev1.FinancialAccountRef{
			Id: r.ID, Name: r.Name, Type: typeToProto(r.Type), Status: statusToProto(r.Status),
		})
	}
	return connect.NewResponse(out), nil
}
