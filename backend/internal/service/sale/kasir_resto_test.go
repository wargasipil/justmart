package sale_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/business"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Card R5: the Kasir resto's order header, its single-method payments and
// the kitchen send.

// acceptance: RESTO-65
func TestSetOrderInfo_TypeNameAndQueueNumber(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 0, common.CounterFlowPayFirst)
	first := cartOf(t, svc, ctx, db, ownerID, "oi-1", 20_000, 1)

	set := func(id string, typ posifacev1.OrderType, name string) (*posifacev1.Sale, error) {
		r, err := svc.SetOrderInfo(ctx, connect.NewRequest(&posifacev1.SetOrderInfoRequest{SaleId: id, OrderType: typ, OrderName: name}))
		if err != nil {
			return nil, err
		}
		return r.Msg.Sale, nil
	}
	s, err := set(first, posifacev1.OrderType_ORDER_TYPE_TAKEAWAY, "  Rina ")
	require.NoError(t, err)
	require.Equal(t, int32(1), s.QueueNo, "the order is numbered while it is taken")
	require.Equal(t, posifacev1.OrderType_ORDER_TYPE_TAKEAWAY, s.OrderType)
	require.Equal(t, "Rina", s.OrderName)

	// UNSPECIFIED keeps the type; the number never changes; "" clears the name.
	s, err = set(first, posifacev1.OrderType_ORDER_TYPE_UNSPECIFIED, "")
	require.NoError(t, err)
	require.Equal(t, int32(1), s.QueueNo)
	require.Equal(t, posifacev1.OrderType_ORDER_TYPE_TAKEAWAY, s.OrderType)
	require.Empty(t, s.OrderName)

	second := cartOf(t, svc, ctx, db, ownerID, "oi-2", 20_000, 1)
	s, err = set(second, posifacev1.OrderType_ORDER_TYPE_OJOL, "")
	require.NoError(t, err)
	require.Equal(t, int32(2), s.QueueNo)

	_, err = set(second, posifacev1.OrderType(99), "")
	require.Equal(t, "sale.order_type_invalid", tokenOf(err))
	long := make([]rune, 61)
	for i := range long {
		long[i] = 'a'
	}
	_, err = set(second, posifacev1.OrderType_ORDER_TYPE_UNSPECIFIED, string(long))
	require.Equal(t, "sale.order_name_too_long", tokenOf(err))

	// A finished order cannot change.
	_, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: first, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	require.NoError(t, err)
	_, err = set(first, posifacev1.OrderType_ORDER_TYPE_DINE_IN, "")
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))

	// Restaurant only (the business gate).
	require.True(t, business.Allowed(business.Restaurant, "/pos_iface.v1.SaleService/SetOrderInfo"))
	require.False(t, business.Allowed(business.Retail, "/pos_iface.v1.SaleService/SetOrderInfo"))
	require.False(t, business.Allowed(business.Pharmacy, "/pos_iface.v1.SaleService/SetOrderInfo"))
}

// acceptance: RESTO-66
func TestKitchenFire_EachDishSentOnce(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 0, common.CounterFlowPayLater)
	saleID := cartOf(t, svc, ctx, db, ownerID, "kf-1", 20_000, 2)
	_, err := svc.SetOrderInfo(ctx, connect.NewRequest(&posifacev1.SetOrderInfoRequest{SaleId: saleID, OrderName: "Meja 3"}))
	require.NoError(t, err)

	// Kirim ke dapur: the first ticket carries both portions, as Makan di sini.
	sent, err := svc.SendSale(ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: saleID}))
	require.NoError(t, err)
	require.Equal(t, posifacev1.OrderType_ORDER_TYPE_DINE_IN, sent.Msg.Sale.OrderType)
	require.Equal(t, int32(2), sent.Msg.Sale.Items[0].FiredQty)
	var ev events.KitchenOrderFired
	lastEvent(t, db, events.TopicKitchenOrderFired, &ev)
	require.Equal(t, saleID, ev.SaleID)
	require.True(t, ev.First)
	require.False(t, ev.Paid)
	require.Equal(t, int32(1), ev.QueueNo)
	require.Equal(t, "Meja 3", ev.OrderName)
	require.Equal(t, "DINE_IN", ev.OrderType)
	require.Len(t, ev.Lines, 1)
	require.Equal(t, int32(2), ev.Lines[0].Qty)
	require.Equal(t, "Menu kf-1", ev.Lines[0].ProductName)

	// Sending again with nothing new sends no ticket.
	_, err = svc.SendSale(ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: saleID}))
	require.NoError(t, err)
	require.Equal(t, int64(1), countEvents(t, db, events.TopicKitchenOrderFired))

	// One more portion: the next ticket carries only it.
	itemID := sent.Msg.Sale.Items[0].Id
	_, err = svc.SetItemQuantity(ctx, connect.NewRequest(&posifacev1.SetItemQuantityRequest{SaleId: saleID, ItemId: itemID, Qty: 3}))
	require.NoError(t, err)
	_, err = svc.SendSale(ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: saleID}))
	require.NoError(t, err)
	lastEvent(t, db, events.TopicKitchenOrderFired, &ev)
	require.False(t, ev.First)
	require.Equal(t, int32(1), ev.Lines[0].Qty)

	// Paying it sends nothing more (every dish is in the kitchen).
	_, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: saleID, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	require.NoError(t, err)
	require.Equal(t, int64(2), countEvents(t, db, events.TopicKitchenOrderFired))

	// Bayar dulu: paying a new order is "Bayar & kirim ke dapur".
	counter := cartOf(t, svc, ctx, db, ownerID, "kf-2", 18_000, 1)
	done, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: counter, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: 20_000}))
	require.NoError(t, err)
	require.Equal(t, posifacev1.OrderType_ORDER_TYPE_DINE_IN, done.Msg.Sale.OrderType)
	lastEvent(t, db, events.TopicKitchenOrderFired, &ev)
	require.Equal(t, counter, ev.SaleID)
	require.True(t, ev.Paid)
	require.True(t, ev.First)
	require.Equal(t, done.Msg.Sale.QueueNo, ev.QueueNo)
}

// acceptance: RESTO-66
func TestKitchenFire_NoneOutsideARestaurant(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	saleID := cartOf(t, svc, ctx, db, ownerID, "kf-r", 18_000, 1)
	done, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: saleID, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	require.NoError(t, err)
	require.Equal(t, posifacev1.OrderType_ORDER_TYPE_UNSPECIFIED, done.Msg.Sale.OrderType)
	require.Zero(t, countEvents(t, db, events.TopicKitchenOrderFired))
	var item model.SaleItem
	require.NoError(t, db.Where("sale_id = ?", saleID).First(&item).Error)
	require.Zero(t, item.FiredQty)
}

// acceptance: RESTO-67
func TestCompleteSale_OneTenderIsNotASplit(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 0, common.CounterFlowPayFirst)
	kas := seedTakingsAccount(t, db, ownerID, "Kas", "cash_account_id")
	qris := seedTakingsAccount(t, db, ownerID, "QRIS", "non_cash_account_id")

	// QRIS alone: a non-cash sale whose tender says QRIS.
	a := cartOf(t, svc, ctx, db, ownerID, "ot-1", 30_000, 1)
	r, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: a,
		Tenders: []*posifacev1.TenderInput{{Method: posifacev1.TenderMethod_TENDER_METHOD_QRIS, Amount: 30_000}}}))
	require.NoError(t, err)
	require.Equal(t, posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH, r.Msg.Sale.PaymentSource)
	require.Len(t, r.Msg.Sale.Tenders, 1)
	require.Equal(t, posifacev1.TenderMethod_TENDER_METHOD_QRIS, r.Msg.Sale.Tenders[0].Method)
	require.Equal(t, qris, r.Msg.Sale.Tenders[0].AccountId)
	var ev events.SaleCompleted
	lastEvent(t, db, events.TopicSaleCompleted, &ev)
	require.Equal(t, "NON_CASH", ev.PaymentSource)

	// Cash alone: what was handed over is the paid amount (change = 5_000).
	b := cartOf(t, svc, ctx, db, ownerID, "ot-2", 15_000, 1)
	r, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: b,
		Tenders: []*posifacev1.TenderInput{{Method: posifacev1.TenderMethod_TENDER_METHOD_CASH, Amount: 15_000, Received: 20_000}}}))
	require.NoError(t, err)
	require.Equal(t, posifacev1.PaymentSource_PAYMENT_SOURCE_CASH, r.Msg.Sale.PaymentSource)
	require.Equal(t, int64(20_000), r.Msg.Sale.PaidAmount)
	require.Equal(t, kas, r.Msg.Sale.Tenders[0].AccountId)
	lastEvent(t, db, events.TopicSaleCompleted, &ev)
	require.Equal(t, "CASH", ev.PaymentSource)
}
