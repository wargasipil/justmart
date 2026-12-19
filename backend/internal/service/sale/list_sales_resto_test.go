package sale_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// Card R10: Pesanan in a restaurant lists by order type, has a "Belum bayar"
// chip for the open orders, and names a split bill's methods.

// acceptance: RESTO-118
func TestListSales_RestaurantOrderTypeOpenOrdersAndTenders(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 0, common.CounterFlowPayLater)

	typed := func(sku string, kind posifacev1.OrderType) string {
		id := cartOf(t, svc, ctx, db, ownerID, sku, 20_000, 1)
		_, err := svc.SetOrderInfo(ctx, connect.NewRequest(&posifacev1.SetOrderInfoRequest{SaleId: id, OrderType: kind}))
		require.NoError(t, err)
		return id
	}
	// Two paid orders: a dine-in split over cash and QRIS, a take-away.
	dine := typed("lo-1", posifacev1.OrderType_ORDER_TYPE_DINE_IN)
	_, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: dine, Tenders: []*posifacev1.TenderInput{
		{Method: posifacev1.TenderMethod_TENDER_METHOD_CASH, Amount: 5_000, Received: 5_000},
		{Method: posifacev1.TenderMethod_TENDER_METHOD_QRIS, Amount: 15_000},
	}}))
	require.NoError(t, err)
	take := typed("lo-2", posifacev1.OrderType_ORDER_TYPE_TAKEAWAY)
	_, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: take, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: 20_000}))
	require.NoError(t, err)
	// One sent to the kitchen, not paid yet; and a cart never sent.
	open := typed("lo-3", posifacev1.OrderType_ORDER_TYPE_TAKEAWAY)
	_, err = svc.SendSale(ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: open}))
	require.NoError(t, err)
	typed("lo-4", posifacev1.OrderType_ORDER_TYPE_DINE_IN)

	list := func(req *posifacev1.ListSalesRequest) []string {
		r, err := svc.ListSales(ctx, connect.NewRequest(req))
		require.NoError(t, err)
		ids := []string{}
		for _, s := range r.Msg.Sales {
			ids = append(ids, s.Id)
		}
		require.Equal(t, int32(len(ids)), r.Msg.Total)
		return ids
	}
	require.ElementsMatch(t, []string{dine, take}, list(&posifacev1.ListSalesRequest{}), "Semua: finished orders only")
	require.Equal(t, []string{take}, list(&posifacev1.ListSalesRequest{OrderType: posifacev1.OrderType_ORDER_TYPE_TAKEAWAY}))
	require.Equal(t, []string{open}, list(&posifacev1.ListSalesRequest{OpenOrders: true}), "Belum bayar: sent, unpaid; a cart is not an order")

	sum, err := svc.GetSalesSummary(ctx, connect.NewRequest(&posifacev1.GetSalesSummaryRequest{OrderType: posifacev1.OrderType_ORDER_TYPE_DINE_IN}))
	require.NoError(t, err)
	require.Equal(t, int64(1), sum.Msg.SaleCount, "the chip's count follows the same filter")

	r, err := svc.ListSales(ctx, connect.NewRequest(&posifacev1.ListSalesRequest{OrderType: posifacev1.OrderType_ORDER_TYPE_DINE_IN}))
	require.NoError(t, err)
	s := r.Msg.Sales[0]
	require.Equal(t, posifacev1.OrderType_ORDER_TYPE_DINE_IN, s.OrderType)
	require.Len(t, s.Tenders, 2, "Bayar: Tunai + QRIS")
	require.Equal(t, posifacev1.TenderMethod_TENDER_METHOD_CASH, s.Tenders[0].Method)
}
