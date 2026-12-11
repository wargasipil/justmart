package purchasing_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	metricifacev1 "github.com/justmart/backend/gen/metric_iface/v1"
	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/metric"
	stocksvc "github.com/justmart/backend/internal/service/stock"
)

// stockReport is the stock report subscribed on a test registry over e's DB: after each purchasing write, fold
// applies the events it announced and ready reads today's Ready stock of one product.
type stockReport struct {
	e   *poEnv
	an  *stocksvc.StockAnalytic
	reg *events.Registry
}

func newStockReport(e *poEnv) *stockReport {
	an := stocksvc.NewStockAnalytic(e.db)
	reg := events.NewRegistry()
	an.RegisterEventHandlers(reg)
	return &stockReport{e: e, an: an, reg: reg}
}

func (s *stockReport) fold(t *testing.T) {
	t.Helper()
	var ids []int64
	require.NoError(t, s.e.db.Raw("SELECT id FROM event_outbox WHERE topic IN ? ORDER BY id",
		[]string{events.TopicStockMoved, events.TopicPurchaseOrderChanged}).Scan(&ids).Error)
	for _, id := range ids {
		_, err := s.reg.Apply(s.e.ctx, s.e.db, stocksvc.ReportSubscriber, id)
		require.NoError(t, err)
	}
}

// ready folds, then reads today's units and units on order of product.
func (s *stockReport) ready(t *testing.T, product string) (units, ongoing int64) {
	t.Helper()
	s.fold(t)
	today := metric.Today()
	resp, err := s.an.MetricData(s.e.ctx, connect.NewRequest(&inventoryifacev1.MetricDataRequest{
		GroupBy: metricifacev1.GroupType_GROUP_TYPE_SUMMARY,
		Filters: []*metricifacev1.FilterItem{
			{F: &metricifacev1.FilterItem_DateRangeFilter{DateRangeFilter: &metricifacev1.DateRangeFilter{DateMin: today, DateMax: today}}},
			{F: &metricifacev1.FilterItem_ProductFilter{ProductFilter: &metricifacev1.ProductFilter{ProductId: product}}},
		},
		MetricIds: []string{"metrics/stock/ready"},
	}))
	require.NoError(t, err)
	m := resp.Msg.MetricDatas[0].GetReadyStockSummary()
	return m.GetUnits(), m.GetOngoing()
}

func (s *stockReport) requireReady(t *testing.T, product string, units, ongoing int64, step string) {
	t.Helper()
	gotUnits, gotOngoing := s.ready(t, product)
	require.Equal(t, [2]int64{units, ongoing}, [2]int64{gotUnits, gotOngoing}, "units, ongoing after: %s", step)
}

// Every purchasing write that changes what an order has on its way, or what is on hand, reaches Ready stock through
// its events: ongoing is ordered − received on DRAFT, SENT and PARTIALLY_RECEIVED orders.
func TestStockReport_PurchasingWritesMoveReadyStock(t *testing.T) {
	t.Parallel()
	e := newPOEnv(t)
	s := newStockReport(e)
	sup := e.seedSupplier(t, "S-RPT-1", "Acme")
	prod := e.seedProduct(t, "RPT-SKU-1", "Paracetamol", 500)

	po := e.createPO(t, sup, prod, 10, 400)
	s.requireReady(t, prod, 0, 10, "create (a draft counts, as on the old product page)")

	_, err := e.pos.UpdatePurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.UpdatePurchaseOrderRequest{
		Id:    po.Id,
		Items: []*purchasingifacev1.PurchaseOrderItemInput{{ProductId: prod, OrderedQty: 12, UnitCostPrice: 400}},
	}))
	require.NoError(t, err)
	s.requireReady(t, prod, 0, 12, "edit to 12")

	e.sendPO(t, po.Id)
	s.requireReady(t, prod, 0, 12, "send")

	item := e.getPO(t, po.Id).Items[0].Id
	partial, err := e.receipts.CreateReceipt(e.ctx, connect.NewRequest(&purchasingifacev1.CreateReceiptRequest{
		PurchaseOrderId: po.Id,
		Lines:           []*purchasingifacev1.ReceiveLineInput{{PurchaseOrderItemId: item, Qty: 5, ExpiryDate: "2099-12-31", BatchNumber: "B-1"}},
	}))
	require.NoError(t, err)
	s.requireReady(t, prod, 5, 7, "receive 5")

	_, cancelledLot := e.receiptItem(t, partial.Msg.Receipt.Id)
	_, err = e.cancelReceipt(partial.Msg.Receipt.Id, "salah input")
	require.NoError(t, err)
	s.requireReady(t, prod, 0, 12, "cancel the receipt (the ledger row is deleted)")
	require.Zero(t, e.countRows(t, "stock_daily_reports", "batch_id = ?", cancelledLot),
		"the deleted ledger row announced itself: its report cell is gone too")

	full := e.receiveFull(t, po.Id, item, 12, "B-2")
	s.requireReady(t, prod, 12, 0, "receive all: RECEIVED is not on its way")

	receiptItem, _ := e.receiptItem(t, full)
	_, err = e.doReturn(po.Id, receiptItem, 2, "rusak")
	require.NoError(t, err)
	units, ongoing := s.ready(t, prod)
	require.Equal(t, int64(10), units, "the return takes 2 off the shelf")
	after := e.getPO(t, po.Id).Items[0]
	require.Equal(t, int64(after.OrderedQty-after.ReceivedQty), ongoing,
		"on its way follows the order's own ordered − received after a return")

	other := e.createPO(t, sup, prod, 4, 400)
	s.requireReady(t, prod, 10, ongoing+4, "a second order")
	_, err = e.pos.VoidPurchaseOrder(e.ctx, connect.NewRequest(&purchasingifacev1.VoidPurchaseOrderRequest{Id: other.Id}))
	require.NoError(t, err)
	s.requireReady(t, prod, 10, ongoing, "void the second order")

	// Folding every event again books nothing more: the report keeps what it booked per order.
	require.NoError(t, e.db.Where("subscriber = ?", stocksvc.ReportSubscriber).Delete(&events.Consumed{}).Error)
	s.requireReady(t, prod, 10, ongoing, "a redelivery of every event")

	// The rebuild books what open orders have on their way now, and the ledger as is.
	require.NoError(t, e.db.Transaction(stocksvc.RebuildReports))
	s.requireReady(t, prod, 10, ongoing, "rebuild")
}
