package sale

import (
	"context"

	"connectrpc.com/connect"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/metric"
	"github.com/justmart/backend/internal/service/common"
)

// MetricSearch ranks the keys of one page of a report table by one field of one sale metric, read from the sale
// report tables in the caller's active warehouse.
//
//   - The request is checked against what the metric declares (group, filters, sort, page): InvalidArgument.
//   - Only keys with rows in the scope; the key DESC breaks every tie, so paging is stable.
//   - No total: it reads limit + 1 and says whether another page follows.
func (a *SaleAnalytic) MetricSearch(
	ctx context.Context,
	req *connect.Request[posifacev1.MetricSearchRequest],
) (*connect.Response[posifacev1.MetricSearchResponse], error) {
	msg := req.Msg
	q, err := saleMetrics.ParseSearch(msg.GetGroupBy(), msg.GetFilters(), msg.GetSort(), msg.GetPage())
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
	src, err := sourceOf(q.Metric)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	keys, err := src.search(a.db.WithContext(ctx), warehouseID, q)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	keys, hasNext := metric.TrimPage(keys, q.Limit)
	return connect.NewResponse(&posifacev1.MetricSearchResponse{Keys: metric.KeysOf(q.Group, keys), HasNext: hasNext}), nil
}
