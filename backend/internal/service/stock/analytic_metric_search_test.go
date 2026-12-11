package stock_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	"github.com/justmart/backend/internal/service/servicetest"
	"github.com/justmart/backend/internal/service/stock"
)

func newStockAnalytic(t *testing.T) *stock.StockAnalytic {
	t.Helper()
	db, _ := servicetest.New(t)
	return stock.NewStockAnalytic(db)
}

func metricMonth() []*metricifacev1.FilterItem {
	return []*metricifacev1.FilterItem{{F: &metricifacev1.FilterItem_DateRangeFilter{
		DateRangeFilter: &metricifacev1.DateRangeFilter{DateMin: "2026-12-01", DateMax: "2026-12-31"}}}}
}

func TestStockMetricSearch_RefusesWhatTheMetricDoesNotDeclare(t *testing.T) {
	t.Parallel()
	svc := newStockAnalytic(t)
	units := &metricifacev1.MetricSort{MetricId: "metrics/stock/ready", Field: "units"}
	page := &metricifacev1.PaginationFilter{Limit: 25}
	user := &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_UserFilter{
		UserFilter: &metricifacev1.UserFilter{UserId: "11111111-1111-4111-8111-111111111111"}}}

	cases := map[string]*inventoryifacev1.MetricSearchRequest{
		"a sale metric": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_DAILY, Filters: metricMonth(), Page: page,
			Sort: &metricifacev1.MetricSort{MetricId: "metrics/sales", Field: "revenue"}},
		"ready stock by cashier": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_USER, Filters: metricMonth(), Sort: units, Page: page},
		"a cashier filter":       {GroupBy: metricifacev1.GroupType_GROUP_TYPE_PRODUCT, Filters: append(metricMonth(), user), Sort: units, Page: page},
		"a page of 500":          {GroupBy: metricifacev1.GroupType_GROUP_TYPE_PRODUCT, Filters: metricMonth(), Sort: units, Page: &metricifacev1.PaginationFilter{Limit: 500}},
	}
	for name, req := range cases {
		_, err := svc.MetricSearch(context.Background(), connect.NewRequest(req))
		require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err), name)
	}
}

func TestStockMetricSearch_AFittingRequestOnAnEmptyWarehouseFindsNothing(t *testing.T) {
	t.Parallel()
	f := newStockFixture(t)
	resp, err := f.an.MetricSearch(f.ctx, connect.NewRequest(&inventoryifacev1.MetricSearchRequest{
		GroupBy: metricifacev1.GroupType_GROUP_TYPE_PRODUCT, Filters: metricMonth(),
		Sort: &metricifacev1.MetricSort{MetricId: "metrics/stock/ready", Field: "expiring_value"},
		Page: &metricifacev1.PaginationFilter{Limit: 25},
	}))
	require.NoError(t, err)
	require.Empty(t, resp.Msg.GetKeys().GetIds().GetIds())
	require.False(t, resp.Msg.HasNext)
}

func TestStockMetricSearch_NeedsACaller(t *testing.T) {
	t.Parallel()
	svc := newStockAnalytic(t)
	_, err := svc.MetricSearch(context.Background(), connect.NewRequest(&inventoryifacev1.MetricSearchRequest{
		GroupBy: metricifacev1.GroupType_GROUP_TYPE_PRODUCT, Filters: metricMonth(),
		Sort: &metricifacev1.MetricSort{MetricId: "metrics/stock/ready", Field: "units"},
		Page: &metricifacev1.PaginationFilter{Limit: 25},
	}))
	require.Equal(t, connect.CodeUnauthenticated, connect.CodeOf(err))
}
