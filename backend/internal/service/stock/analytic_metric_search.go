package stock

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/metric"
	"github.com/justmart/backend/internal/service/common"
)

// MetricSearch ranks the keys of one page by one field of one stock metric, read from the stock report tables in the
// caller's active warehouse (analytic_read.go: a position on a day, never a sum over the range).
//
//   - The request is checked against what the metric declares (group, filters, sort, page): InvalidArgument.
//   - Only keys with something on hand or on order; the key DESC breaks every tie, so paging is stable.
//   - No total: it reads limit + 1 and says whether another page follows.
func (a *StockAnalytic) MetricSearch(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.MetricSearchRequest],
) (*connect.Response[inventoryifacev1.MetricSearchResponse], error) {
	msg := req.Msg
	q, err := stockMetrics.ParseSearch(msg.GetGroupBy(), msg.GetFilters(), msg.GetSort(), msg.GetPage())
	if err != nil {
		return nil, err
	}
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	warehouseID, err := common.ResolveWarehouse(ctx, a.db, caller)
	if err != nil {
		return nil, err
	}
	if err := checkServed(q.Metric); err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	keys, err := readySearch(a.db.WithContext(ctx), warehouseID, q)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	keys, hasNext := metric.TrimPage(keys, q.Limit)
	return connect.NewResponse(&inventoryifacev1.MetricSearchResponse{Keys: metric.KeysOf(q.Group, keys), HasNext: hasNext}), nil
}
