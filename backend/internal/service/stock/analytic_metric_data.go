package stock

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/metric"
	"github.com/justmart/backend/internal/service/common"
)

// MetricData fills the keys a search returned with every asked stock metric, or, grouped by SUMMARY, reads the
// headline over the same filters. Read from the stock report tables in the caller's active warehouse; every figure is
// a position on a day (analytic_read.go), so the headline is the position on the range's last day, not a sum of rows.
//
//   - The request is checked against what every asked metric declares (group, filters, keys): InvalidArgument.
//   - The filters scope the numbers, never the keys: every asked key comes back, all zero when nothing matched.
//   - One answer per asked metric, in the asked order; as_of_unix says up to when the stock events are folded.
func (a *StockAnalytic) MetricData(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.MetricDataRequest],
) (*connect.Response[inventoryifacev1.MetricDataResponse], error) {
	msg := req.Msg
	q, err := stockMetrics.ParseData(msg.GetGroupBy(), msg.GetFilters(), msg.GetKeys(), msg.GetMetricIds())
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
	db := a.db.WithContext(ctx)

	// "As of" is read before the figures: a fold landing during the reads is then in the figures, never claimed by
	// the time without being read.
	asOf, err := stockReportAsOf(db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	keys := q.IDs
	if metric.IsTimeGroup(q.Group) {
		keys = q.Days
	}
	datas := make([]*inventoryifacev1.MetricData, 0, len(q.Metrics))
	for _, m := range q.Metrics {
		if err := checkServed(m); err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		data := &inventoryifacev1.MetricData{}
		if q.Group == metricifacev1.GroupType_GROUP_TYPE_SUMMARY {
			row, err := readySummary(db, warehouseID, q.Filters)
			if err != nil {
				return nil, connect.NewError(connect.CodeInternal, err)
			}
			m.SetSummary(data.ProtoReflect(), row)
		} else {
			rows, err := readyFill(db, warehouseID, q.Group, q.Filters, keys)
			if err != nil {
				return nil, connect.NewError(connect.CodeInternal, err)
			}
			m.SetByKey(data.ProtoReflect(), keys, rows)
		}
		datas = append(datas, data)
	}
	return connect.NewResponse(&inventoryifacev1.MetricDataResponse{MetricDatas: datas, AsOfUnix: asOf}), nil
}
