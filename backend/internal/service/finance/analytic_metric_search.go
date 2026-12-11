package finance

import (
	"context"

	"connectrpc.com/connect"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	"github.com/justmart/backend/internal/metric"
)

// MetricSearch ranks the keys of one page by one field of the finance metric, read from the Keuangan ledger
// (analytic_read.go): accounts over the range, or periods.
//
//   - The request is checked against what the metric declares (group, filters, sort, page): InvalidArgument.
//   - Only keys with a balance or a movement; the key DESC breaks every tie, so paging is stable.
//   - No total: it reads limit + 1 and says whether another page follows.
//   - Every account, whichever warehouse is active: an account is the shop's, not a warehouse's.
func (a *FinanceAnalytic) MetricSearch(
	ctx context.Context,
	req *connect.Request[financeifacev1.MetricSearchRequest],
) (*connect.Response[financeifacev1.MetricSearchResponse], error) {
	msg := req.Msg
	q, err := financeMetrics.ParseSearch(msg.GetGroupBy(), msg.GetFilters(), msg.GetSort(), msg.GetPage())
	if err != nil {
		return nil, err
	}
	if err := checkServed(q.Metric); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	keys, err := accountsSearch(a.db.WithContext(ctx), q)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	keys, hasNext := metric.TrimPage(keys, q.Limit)
	return connect.NewResponse(&financeifacev1.MetricSearchResponse{Keys: metric.KeysOf(q.Group, keys), HasNext: hasNext}), nil
}
