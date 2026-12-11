package finance

import (
	"context"

	"connectrpc.com/connect"

	financeifacev1 "github.com/justmart/backend/gen/finance_iface/v1"
	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	"github.com/justmart/backend/internal/metric"
)

// MetricData fills the keys a search returned with every asked finance metric, or, grouped by SUMMARY, reads the
// headline over the same filters. Read from the Keuangan ledger (analytic_read.go); the balances are positions, so
// the headline's opening and closing are the range's, not a sum over its periods.
//
//   - The request is checked against what every asked metric declares (group, filters, keys): InvalidArgument.
//   - The filters scope the numbers, never the keys: every asked key comes back, all zero when nothing matched.
//   - One answer per asked metric, in the asked order; as_of_unix says up to when the money events are posted.
func (a *FinanceAnalytic) MetricData(
	ctx context.Context,
	req *connect.Request[financeifacev1.MetricDataRequest],
) (*connect.Response[financeifacev1.MetricDataResponse], error) {
	msg := req.Msg
	q, err := financeMetrics.ParseData(msg.GetGroupBy(), msg.GetFilters(), msg.GetKeys(), msg.GetMetricIds())
	if err != nil {
		return nil, err
	}
	db := a.db.WithContext(ctx)

	// "As of" is read before the figures: a posting landing during the reads is then in the figures, never claimed
	// by the time without being read.
	asOf, err := ledgerAsOf(db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	keys := q.IDs
	if metric.IsTimeGroup(q.Group) {
		keys = q.Days
	}
	datas := make([]*financeifacev1.MetricData, 0, len(q.Metrics))
	for _, m := range q.Metrics {
		if err := checkServed(m); err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		data := &financeifacev1.MetricData{}
		if q.Group == metricifacev1.GroupType_GROUP_TYPE_SUMMARY {
			row, err := accountsSummary(db, q.Filters)
			if err != nil {
				return nil, connect.NewError(connect.CodeInternal, err)
			}
			m.SetSummary(data.ProtoReflect(), row)
		} else {
			rows, err := accountsFill(db, q.Group, q.Filters, keys)
			if err != nil {
				return nil, connect.NewError(connect.CodeInternal, err)
			}
			m.SetByKey(data.ProtoReflect(), keys, rows)
		}
		datas = append(datas, data)
	}
	return connect.NewResponse(&financeifacev1.MetricDataResponse{MetricDatas: datas, AsOfUnix: asOf}), nil
}
