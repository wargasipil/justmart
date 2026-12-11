package stock_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
)

func TestStockMetricData_RefusesWhatTheMetricDoesNotDeclare(t *testing.T) {
	t.Parallel()
	svc := newStockAnalytic(t)
	ready := []string{"metrics/stock/ready"}
	dayKeys := func(days ...string) *metricifacev1.MetricKeys {
		return &metricifacev1.MetricKeys{K: &metricifacev1.MetricKeys_Days{Days: &metricifacev1.DayList{Days: days}}}
	}

	cases := map[string]*inventoryifacev1.MetricDataRequest{
		"a sale metric":           {GroupBy: metricifacev1.GroupType_GROUP_TYPE_SUMMARY, Filters: metricMonth(), MetricIds: []string{"metrics/sales"}},
		"ready stock by customer": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_CUSTOMER, Filters: metricMonth(), MetricIds: ready},
		"a month keyed mid-month": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_MONTHLY, Filters: metricMonth(),
			Keys: dayKeys("2026-12-15"), MetricIds: ready},
		"no date range": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_SUMMARY, MetricIds: ready},
	}
	for name, req := range cases {
		_, err := svc.MetricData(context.Background(), connect.NewRequest(req))
		require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err), name)
	}
}

func TestStockMetricData_AFittingRequestOnAnEmptyWarehouseIsAllZero(t *testing.T) {
	t.Parallel()
	f := newStockFixture(t)
	resp, err := f.an.MetricData(f.ctx, connect.NewRequest(&inventoryifacev1.MetricDataRequest{
		GroupBy: metricifacev1.GroupType_GROUP_TYPE_MONTHLY, Filters: metricMonth(),
		Keys:      &metricifacev1.MetricKeys{K: &metricifacev1.MetricKeys_Days{Days: &metricifacev1.DayList{Days: []string{"2026-12-01"}}}},
		MetricIds: []string{"metrics/stock/ready"},
	}))
	require.NoError(t, err)
	require.Len(t, resp.Msg.MetricDatas, 1)
	items := resp.Msg.MetricDatas[0].GetReadyStockByKey().GetItems()
	require.Contains(t, items, "2026-12-01")
	require.Zero(t, items["2026-12-01"].GetUnits())
}
