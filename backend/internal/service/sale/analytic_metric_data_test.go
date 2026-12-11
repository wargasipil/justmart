package sale_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/metric"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
)

func TestSaleMetricData_RefusesWhatTheMetricsDoNotDeclare(t *testing.T) {
	t.Parallel()
	svc := newSaleAnalytic(t)
	both := []string{"metrics/sales", "metrics/sales/items"}
	customer := &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_CustomerFilter{
		CustomerFilter: &metricifacev1.CustomerFilter{CustomerId: "22222222-2222-4222-8222-222222222222"}}}
	userKeys := &metricifacev1.MetricKeys{K: &metricifacev1.MetricKeys_Ids{Ids: &metricifacev1.IDList{Ids: []string{""}}}}

	cases := map[string]*posifacev1.MetricDataRequest{
		"no metric":          {GroupBy: metricifacev1.GroupType_GROUP_TYPE_SUMMARY, Filters: metricMonth()},
		"a stock metric":     {GroupBy: metricifacev1.GroupType_GROUP_TYPE_SUMMARY, Filters: metricMonth(), MetricIds: []string{"metrics/stock/ready"}},
		"a filter one lacks": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_SUMMARY, Filters: append(metricMonth(), customer), MetricIds: both},
		"a group one lacks":  {GroupBy: metricifacev1.GroupType_GROUP_TYPE_CUSTOMER, Filters: metricMonth(), MetricIds: both},
		"the walk-in key by cashier": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_USER, Filters: metricMonth(),
			Keys: userKeys, MetricIds: []string{"metrics/sales"}},
		"keys on the headline": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_SUMMARY, Filters: metricMonth(),
			Keys: userKeys, MetricIds: []string{"metrics/sales"}},
		"Refunds by product": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_PRODUCT, Filters: metricMonth(),
			Keys: userKeys, MetricIds: []string{"metrics/sales/refunds"}},
		"a product filter on Refunds": {GroupBy: metricifacev1.GroupType_GROUP_TYPE_SUMMARY,
			Filters: append(metricMonth(), &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_ProductFilter{
				ProductFilter: &metricifacev1.ProductFilter{ProductId: "33333333-3333-4333-8333-333333333333"}}}),
			MetricIds: []string{"metrics/sales/refunds"}},
	}
	for name, req := range cases {
		_, err := svc.MetricData(context.Background(), connect.NewRequest(req))
		require.Equal(t, connect.CodeInvalidArgument, connect.CodeOf(err), name)
	}
}

// The filters scope the numbers, never the keys; the headline is the sum of every row; the service fee is in Sales
// and not in Product sales; another warehouse's sales are not in the caller's.
func TestSaleMetricData_FillsEveryAskedKeyWithinTheScope(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	cashierID := seedCashier(t, f.db, "data-cashier@example.com")
	cashier := servicetest.CtxAs(context.Background(), "CASHIER", cashierID)

	feeSale := f.sell(t, f.ctx, f.productA, 2, at("2026-12-01", 9, 0)) // 4000 + a 1000 fee
	require.NoError(t, f.db.Exec("UPDATE sales SET biaya_jasa = 1000, total = total + 1000 WHERE id = ?", feeSale).Error)
	f.sell(t, cashier, f.productB, 1, at("2026-12-02", 9, 0)) // 3000
	elsewhere := f.sell(t, f.ctx, f.productB, 5, at("2026-12-02", 10, 0))
	other := model.Warehouse{Name: "Gudang Dua", Code: "DUA"}
	require.NoError(t, f.db.Create(&other).Error)
	require.NoError(t, f.db.Exec("UPDATE sales SET warehouse_id = ? WHERE id = ?", other.ID, elsewhere).Error)
	f.fold(t)

	month := func(group metricifacev1.GroupType, keys *metricifacev1.MetricKeys, extra ...*metricifacev1.FilterItem) *posifacev1.MetricDataRequest {
		req := dataRequest(group, "2026-12-01", "2026-12-31", keys, "metrics/sales", "metrics/sales/items")
		req.Filters = append(req.Filters, extra...)
		return req
	}
	users := metric.KeysOf(metricifacev1.GroupType_GROUP_TYPE_USER, []string{f.ownerID, cashierID})

	resp, err := f.an.MetricData(f.ctx, connect.NewRequest(month(metricifacev1.GroupType_GROUP_TYPE_USER, users)))
	require.NoError(t, err)
	sales := resp.Msg.MetricDatas[0].GetSalesByKey().GetItems()
	items := resp.Msg.MetricDatas[1].GetSalesItemsByKey().GetItems()
	require.Equal(t, int64(5000), sales[f.ownerID].GetRevenue(), "fee included; the other warehouse's sale is not")
	require.Equal(t, int64(1000), sales[f.ownerID].GetServiceFee())
	require.Equal(t, int64(4000), items[f.ownerID].GetItemRevenue(), "a product's revenue carries no fee")
	require.Equal(t, int64(3000), sales[cashierID].GetRevenue())

	summary, err := f.an.MetricData(f.ctx, connect.NewRequest(month(metricifacev1.GroupType_GROUP_TYPE_SUMMARY, nil)))
	require.NoError(t, err)
	require.Equal(t, sales[f.ownerID].GetRevenue()+sales[cashierID].GetRevenue(),
		summary.Msg.MetricDatas[0].GetSalesSummary().GetRevenue(), "the headline is the sum of the rows")
	require.Equal(t, items[f.ownerID].GetQtySold()+items[cashierID].GetQtySold(),
		summary.Msg.MetricDatas[1].GetSalesItemsSummary().GetQtySold())

	onlyCashier := &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_UserFilter{UserFilter: &metricifacev1.UserFilter{UserId: cashierID}}}
	resp, err = f.an.MetricData(f.ctx, connect.NewRequest(month(metricifacev1.GroupType_GROUP_TYPE_USER, users, onlyCashier)))
	require.NoError(t, err)
	sales = resp.Msg.MetricDatas[0].GetSalesByKey().GetItems()
	require.Contains(t, sales, f.ownerID, "a filter scopes the numbers, never the keys")
	require.Equal(t, int64(0), sales[f.ownerID].GetRevenue())
	require.Equal(t, int64(3000), sales[cashierID].GetRevenue())
}

func TestSaleMetricData_WalkInSalesAreTheEmptyCustomerAndWeeksStartOnMonday(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	f.sell(t, f.ctx, f.productA, 1, at("2026-12-06", 9, 0)) // a Sunday: the week of Monday 11-30
	f.sell(t, f.ctx, f.productA, 2, at("2026-12-07", 9, 0)) // the next Monday
	f.fold(t)

	customers := metric.KeysOf(metricifacev1.GroupType_GROUP_TYPE_CUSTOMER, []string{""})
	resp, err := f.an.MetricData(f.ctx, connect.NewRequest(dataRequest(metricifacev1.GroupType_GROUP_TYPE_CUSTOMER,
		"2026-12-01", "2026-12-31", customers, "metrics/sales")))
	require.NoError(t, err)
	require.Equal(t, int64(6000), resp.Msg.MetricDatas[0].GetSalesByKey().GetItems()[""].GetRevenue())

	weeks := metric.KeysOf(metricifacev1.GroupType_GROUP_TYPE_WEEKLY, []string{"2026-11-30", "2026-12-07"})
	resp, err = f.an.MetricData(f.ctx, connect.NewRequest(dataRequest(metricifacev1.GroupType_GROUP_TYPE_WEEKLY,
		"2026-12-01", "2026-12-31", weeks, "metrics/sales")))
	require.NoError(t, err)
	byWeek := resp.Msg.MetricDatas[0].GetSalesByKey().GetItems()
	require.Equal(t, int64(2000), byWeek["2026-11-30"].GetRevenue(), "a week cut by the range keeps its Monday key")
	require.Equal(t, int64(4000), byWeek["2026-12-07"].GetRevenue())
}

// Refunds are keyed like Sales: USER is the sale's cashier, CUSTOMER its customer ("" = walk-in). The filters scope the
// numbers, never the keys; the headline is the sum of the rows; another warehouse's refunds are not in the caller's.
func TestSaleMetricData_RefundsByCashierAndCustomerWithinTheScope(t *testing.T) {
	t.Parallel()
	f := newReportFixture(t)
	cashierID := seedCashier(t, f.db, "refund-cashier@example.com")
	cashier := servicetest.CtxAs(context.Background(), "CASHIER", cashierID)
	customer := model.Customer{Name: "Bu Sari"}
	require.NoError(t, f.db.Create(&customer).Error)

	theirs := f.sell(t, cashier, f.productB, 1, at("2026-12-02", 9, 0)) // 3000
	require.NoError(t, f.db.Exec("UPDATE sales SET customer_id = ? WHERE id = ?", customer.ID, theirs).Error)
	mine := f.sell(t, f.ctx, f.productA, 2, at("2026-12-01", 9, 0)) // 4000, walk-in
	elsewhere := f.sell(t, f.ctx, f.productA, 1, at("2026-12-01", 10, 0))
	f.sell(t, f.ctx, f.productA, 1, at("2026-12-01", 11, 0)) // never refunded
	f.refundAs(t, theirs, at("2026-12-05", 9, 0), true)
	f.refundAs(t, mine, at("2026-12-06", 9, 0), false)
	f.refundAs(t, elsewhere, at("2026-12-06", 10, 0), true)
	other := model.Warehouse{Name: "Gudang Dua", Code: "DUA"}
	require.NoError(t, f.db.Create(&other).Error)
	require.NoError(t, f.db.Exec("UPDATE sales SET warehouse_id = ? WHERE id = ?", other.ID, elsewhere).Error)
	f.fold(t)

	month := func(group metricifacev1.GroupType, keys *metricifacev1.MetricKeys, extra ...*metricifacev1.FilterItem) *posifacev1.MetricDataRequest {
		req := dataRequest(group, "2026-12-01", "2026-12-31", keys, "metrics/sales/refunds")
		req.Filters = append(req.Filters, extra...)
		return req
	}
	users := metric.KeysOf(metricifacev1.GroupType_GROUP_TYPE_USER, []string{f.ownerID, cashierID})
	resp, err := f.an.MetricData(f.ctx, connect.NewRequest(month(metricifacev1.GroupType_GROUP_TYPE_USER, users)))
	require.NoError(t, err)
	byUser := resp.Msg.MetricDatas[0].GetSalesRefundsByKey().GetItems()
	require.Equal(t, int64(1), byUser[f.ownerID].GetRefundCount(), "the other warehouse's refund is not counted")
	require.Equal(t, int64(4000), byUser[f.ownerID].GetRefundAmount())
	require.Equal(t, int64(0), byUser[f.ownerID].GetRestockedCount(), "a money-only refund")
	require.Equal(t, int64(3000), byUser[cashierID].GetRefundAmount(), "the sale's cashier, not who refunded it")
	require.Equal(t, int64(1), byUser[cashierID].GetRestockedCount())

	customers := metric.KeysOf(metricifacev1.GroupType_GROUP_TYPE_CUSTOMER, []string{"", customer.ID})
	resp, err = f.an.MetricData(f.ctx, connect.NewRequest(month(metricifacev1.GroupType_GROUP_TYPE_CUSTOMER, customers)))
	require.NoError(t, err)
	byCustomer := resp.Msg.MetricDatas[0].GetSalesRefundsByKey().GetItems()
	require.Equal(t, int64(4000), byCustomer[""].GetRefundAmount(), "walk-in refunds are the empty customer")
	require.Equal(t, int64(3000), byCustomer[customer.ID].GetRefundAmount())

	summary, err := f.an.MetricData(f.ctx, connect.NewRequest(month(metricifacev1.GroupType_GROUP_TYPE_SUMMARY, nil)))
	require.NoError(t, err)
	head := summary.Msg.MetricDatas[0].GetSalesRefundsSummary()
	require.Equal(t, byUser[f.ownerID].GetRefundCount()+byUser[cashierID].GetRefundCount(), head.GetRefundCount(),
		"the headline is the sum of the rows")
	require.Equal(t, int64(7000), head.GetRefundAmount())
	require.Equal(t, int64(1), head.GetRestockedCount())

	onlyCustomer := &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_CustomerFilter{
		CustomerFilter: &metricifacev1.CustomerFilter{CustomerId: customer.ID}}}
	resp, err = f.an.MetricData(f.ctx, connect.NewRequest(month(metricifacev1.GroupType_GROUP_TYPE_USER, users, onlyCustomer)))
	require.NoError(t, err)
	byUser = resp.Msg.MetricDatas[0].GetSalesRefundsByKey().GetItems()
	require.Contains(t, byUser, f.ownerID, "a filter scopes the numbers, never the keys")
	require.Equal(t, int64(0), byUser[f.ownerID].GetRefundCount())
	require.Equal(t, int64(3000), byUser[cashierID].GetRefundAmount())

	onlyCashier := &metricifacev1.FilterItem{F: &metricifacev1.FilterItem_UserFilter{UserFilter: &metricifacev1.UserFilter{UserId: cashierID}}}
	resp, err = f.an.MetricData(f.ctx, connect.NewRequest(month(metricifacev1.GroupType_GROUP_TYPE_CUSTOMER, customers, onlyCashier)))
	require.NoError(t, err)
	byCustomer = resp.Msg.MetricDatas[0].GetSalesRefundsByKey().GetItems()
	require.Equal(t, int64(0), byCustomer[""].GetRefundAmount())
	require.Equal(t, int64(3000), byCustomer[customer.ID].GetRefundAmount())
}
