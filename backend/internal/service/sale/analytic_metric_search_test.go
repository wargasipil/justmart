package sale_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/sale"
	"github.com/justmart/backend/internal/service/servicetest"
)

func newSaleAnalytic(t *testing.T) *sale.SaleAnalytic {
	t.Helper()
	db, _ := servicetest.New(t)
	return sale.NewSaleAnalytic(db)
}

func metricMonth() []*metricifacev1.FilterItem {
	return []*metricifacev1.FilterItem{{F: &metricifacev1.FilterItem_DateRangeFilter{
		DateRangeFilter: &metricifacev1.DateRangeFilter{DateMin: "2026-12-01", DateMax: "2026-12-31"}}}}
}

func TestSaleMetricSearch_RefusesWhatTheMetricDoesNotDeclare(t *testing.T) {
	t.Parallel()
	svc := newSaleAnalytic(t)
	revenue := &metricifacev1.MetricSort{MetricId: "metrics/sales", Field: "revenue"}
	page := &metricifacev1.PaginationFilter{Limit: 25}
	productFilter := &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_ProductFilter{
		ProductFilter: &metricifacev1.ProductFilter{ProductId: "33333333-3333-4333-8333-333333333333"}}}

	cases := map[string]*posifacev1.MetricSearchRequest{
		"a stock metric": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_DAILY, Filters: metricMonth(), Page: page,
			Sort: &metricifacev1.MetricSort{MetricId: "metrics/stock/ready", Field: "units"}},
		"the headline": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_SUMMARY, Filters: metricMonth(), Sort: revenue, Page: page},
		"a product filter on Sales": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_DAILY,
			Filters: append(metricMonth(), productFilter), Sort: revenue, Page: page},
		"Sales by product": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_PRODUCT, Filters: metricMonth(), Sort: revenue, Page: page},
		"no date range":    {GroupBy: metricifacev1.GroupType_GROUP_TYPE_DAILY, Sort: revenue, Page: page},
		"Refunds by product": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_PRODUCT, Filters: metricMonth(), Page: page,
			Sort: &metricifacev1.MetricSort{MetricId: "metrics/sales/refunds", Field: "refund_amount"}},
		"a Sales field on Refunds": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_USER, Filters: metricMonth(), Page: page,
			Sort: &metricifacev1.MetricSort{MetricId: "metrics/sales/refunds", Field: "revenue"}},
	}
	for name, req := range cases {
		_, err := svc.MetricSearch(context.Background(), connect.NewRequest(req))
		require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err), name)
	}
}

func searchRequest(group metricifacev1.GroupType, metricID, field string, offset, limit int32) *posifacev1.MetricSearchRequest {
	return &posifacev1.MetricSearchRequest{
		GroupBy: group,
		Filters: []*metricifacev1.FilterItem{{F: &metricifacev1.FilterItem_DateRangeFilter{
			DateRangeFilter: &metricifacev1.DateRangeFilter{DateMin: "2026-12-01", DateMax: "2026-12-31"}}}},
		Sort: &metricifacev1.MetricSort{MetricId: metricID, Field: field},
		Page: &metricifacev1.PaginationFilter{Offset: offset, Limit: limit},
	}
}

// Products ranked by revenue, the tie broken by the key DESC, paged by has_next with no total.
func TestSaleMetricSearch_RanksPagesAndBreaksTiesByKey(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	productC := seedProduct(t, f.db, "rpt-c", "Cetirizine", 3000)
	seedStock(t, f.db, productC, f.ownerID, 50)
	f.sell(t, f.ctx, f.productA, 3, at("2026-12-05", 9, 0)) // 6000
	f.sell(t, f.ctx, f.productB, 1, at("2026-12-05", 9, 0)) // 3000
	f.sell(t, f.ctx, productC, 1, at("2026-12-06", 9, 0))   // 3000: ties with B
	f.sell(t, f.ctx, f.productA, 1, at("2026-11-30", 9, 0)) // before the range: not ranked
	f.fold(t)

	tied := []string{f.productB, productC}
	if tied[0] < tied[1] {
		tied[0], tied[1] = tied[1], tied[0] // the key DESC first
	}
	page := func(offset int32) ([]string, bool) {
		resp, err := f.an.MetricSearch(f.ctx, connect.NewRequest(searchRequest(
			metricifacev1.GroupType_GROUP_TYPE_PRODUCT, "metrics/sales/items", "item_revenue", offset, 2)))
		require.NoError(t, err)
		return resp.Msg.GetKeys().GetIds().GetIds(), resp.Msg.GetHasNext()
	}
	keys, next := page(0)
	require.Equal(t, []string{f.productA, tied[0]}, keys)
	require.True(t, next)
	keys, next = page(2)
	require.Equal(t, []string{tied[1]}, keys)
	require.False(t, next)

	// Ranked by a time group: the busiest day first.
	resp, err := f.an.MetricSearch(f.ctx, connect.NewRequest(searchRequest(
		metricifacev1.GroupType_GROUP_TYPE_DAILY, "metrics/sales", "revenue", 0, 10)))
	require.NoError(t, err)
	require.Equal(t, []string{"2026-12-05", "2026-12-06"}, resp.Msg.GetKeys().GetDays().GetDays())
}

// Refunds decide their own rows: cashiers ranked by the amount refunded (a tie broken by the key DESC, paged by
// has_next), and days ranked by refunds count the REFUND's day, so a sale made before the range and refunded inside it
// is a row while a sale made inside the range and never refunded is not.
func TestSaleMetricSearch_RanksRefundsOnTheRefundDay(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	c1 := seedCashier(t, f.db, "rank-1@example.com")
	c2 := seedCashier(t, f.db, "rank-2@example.com")
	cashier1 := servicetest.CtxAs(context.Background(), "CASHIER", c1)
	ownerSale := f.sell(t, f.ctx, f.productA, 3, at("2026-11-30", 9, 0)) // 6000, sold before the range
	s1a := f.sell(t, cashier1, f.productA, 1, at("2026-12-02", 9, 0))    // c1: two refunds, 2000 each
	s1b := f.sell(t, cashier1, f.productA, 1, at("2026-12-02", 9, 30))
	s2 := f.sell(t, servicetest.CtxAs(context.Background(), "CASHIER", c2), f.productA, 2, at("2026-12-02", 10, 0))
	f.sell(t, f.ctx, f.productB, 5, at("2026-12-03", 9, 0)) // the busiest sale, never refunded
	f.refundAs(t, ownerSale, at("2026-12-04", 9, 0), false)
	f.refundAs(t, s1a, at("2026-12-07", 9, 0), true)
	f.refundAs(t, s1b, at("2026-12-07", 9, 30), true)
	f.refundAs(t, s2, at("2026-12-07", 10, 0), true) // 4000 each for c1 and c2: a tie; by count c1 would lead
	f.fold(t)

	tied := []string{c1, c2}
	if tied[0] < tied[1] {
		tied[0], tied[1] = tied[1], tied[0] // the key DESC first
	}
	page := func(offset int32) ([]string, bool) {
		resp, err := f.an.MetricSearch(f.ctx, connect.NewRequest(searchRequest(
			metricifacev1.GroupType_GROUP_TYPE_USER, "metrics/sales/refunds", "refund_amount", offset, 2)))
		require.NoError(t, err)
		return resp.Msg.GetKeys().GetIds().GetIds(), resp.Msg.GetHasNext()
	}
	keys, next := page(0)
	require.Equal(t, []string{f.ownerID, tied[0]}, keys)
	require.True(t, next)
	keys, next = page(2)
	require.Equal(t, []string{tied[1]}, keys)
	require.False(t, next)

	resp, err := f.an.MetricSearch(f.ctx, connect.NewRequest(searchRequest(
		metricifacev1.GroupType_GROUP_TYPE_DAILY, "metrics/sales/refunds", "refund_count", 0, 10)))
	require.NoError(t, err)
	require.Equal(t, []string{"2026-12-07", "2026-12-04"}, resp.Msg.GetKeys().GetDays().GetDays())
}

func TestSaleMetricSearch_NeedsACaller(t *testing.T) {
	t.Parallel()
	svc := newSaleAnalytic(t)
	_, err := svc.MetricSearch(context.Background(), connect.NewRequest(searchRequest(
		metricifacev1.GroupType_GROUP_TYPE_USER, "metrics/sales", "revenue", 0, 25)))
	require.Equal(t, connect.CodeUnauthenticated, connect.CodeOf(err))
}
