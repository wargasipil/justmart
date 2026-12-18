package sale_test

import (
	"context"
	"errors"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
	salesvc "github.com/justmart/backend/internal/service/sale"
)

// Card R3: service charge, split payment and open orders (restaurant).

// restaurantShop binds the restaurant type and stores the checkout settings.
func restaurantShop(t *testing.T, db *gorm.DB, serviceBP int32, flow string) {
	t.Helper()
	require.NoError(t, common.SetBussinessType(context.Background(), db, common.BussinessTypeRestaurant))
	require.NoError(t, common.SetCheckoutSettings(context.Background(), db, serviceBP, flow))
}

// cartOf opens a draft holding qty of a fresh stocked product at price.
func cartOf(t *testing.T, svc *salesvc.SaleService, ctx context.Context, db *gorm.DB, ownerID, sku string, price int64, qty int32) string {
	t.Helper()
	pid := seedProduct(t, db, sku, "Menu "+sku, price)
	seedStock(t, db, pid, ownerID, 100)
	saleID := startDraft(t, svc, ctx)
	_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: pid, Qty: qty}))
	require.NoError(t, err)
	return saleID
}

func tokenOf(err error) string {
	var ce *connect.Error
	if errors.As(err, &ce) {
		return ce.Message()
	}
	return ""
}

// acceptance: RESTO-30
func TestServiceCharge_AddedToTheBillInARestaurant(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 500, common.CounterFlowPayFirst) // 5%
	saleID := cartOf(t, svc, ctx, db, ownerID, "sc-1", 27_000, 2)
	_, err := svc.SetCartDiscount(ctx, connect.NewRequest(&posifacev1.SetCartDiscountRequest{SaleId: saleID, DiscountValue: 4_000}))
	require.NoError(t, err)

	got, err := svc.GetSale(ctx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: saleID}))
	require.NoError(t, err)
	s := got.Msg.Sale
	require.Equal(t, int64(54_000), s.Subtotal)
	require.Equal(t, int32(500), s.ServiceChargeBp)
	require.Equal(t, int64(2_500), s.ServiceCharge, "5% of the bill after the discount (50_000)")
	require.Equal(t, int64(52_500), s.Total)

	// Completing freezes it: a later rate change leaves the paid sale alone.
	done, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: saleID, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	require.NoError(t, err)
	require.Equal(t, int64(2_500), done.Msg.Sale.ServiceCharge)
	require.Equal(t, int32(1), done.Msg.Sale.QueueNo, "the day's first order")
	require.NoError(t, common.SetCheckoutSettings(context.Background(), db, 1000, common.CounterFlowPayFirst))
	again, err := svc.GetSale(ctx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: saleID}))
	require.NoError(t, err)
	require.Equal(t, int64(52_500), again.Msg.Sale.Total)
	require.Equal(t, int32(500), again.Msg.Sale.ServiceChargeBp)
}

// acceptance: RESTO-31
func TestServiceCharge_NoneOutsideARestaurant(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	// A rate left from when the shop was a restaurant charges nothing in retail.
	require.NoError(t, common.SetCheckoutSettings(context.Background(), db, 1000, common.CounterFlowPayFirst))
	saleID := cartOf(t, svc, ctx, db, ownerID, "sc-2", 10_000, 1)
	got, err := svc.GetSale(ctx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: saleID}))
	require.NoError(t, err)
	require.Zero(t, got.Msg.Sale.ServiceCharge)
	require.Equal(t, int64(10_000), got.Msg.Sale.Total)
	done, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: saleID, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH}))
	require.NoError(t, err)
	require.Zero(t, done.Msg.Sale.QueueNo, "queue numbers are a restaurant's")
}

// acceptance: RESTO-32
func TestCompleteSale_SplitPaymentPostsPerAccount(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	restaurantShop(t, db, 500, common.CounterFlowPayFirst)
	kas := seedTakingsAccount(t, db, ownerID, "Kas", "cash_account_id")
	qris := seedTakingsAccount(t, db, ownerID, "QRIS", "non_cash_account_id")
	saleID := cartOf(t, svc, ctx, db, ownerID, "sp-1", 110_000, 1) // total 115_500

	resp, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: saleID,
		Tenders: []*posifacev1.TenderInput{
			{Method: posifacev1.TenderMethod_TENDER_METHOD_CASH, Amount: 50_000, Received: 60_000},
			{Method: posifacev1.TenderMethod_TENDER_METHOD_QRIS, Amount: 40_000},
			{Method: posifacev1.TenderMethod_TENDER_METHOD_CARD, Amount: 25_500},
		},
	}))
	require.NoError(t, err)
	s := resp.Msg.Sale
	require.Equal(t, int64(115_500), s.Total)
	require.Equal(t, posifacev1.PaymentSource_PAYMENT_SOURCE_SPLIT, s.PaymentSource)
	require.Equal(t, int64(125_500), s.PaidAmount, "what was handed over: 10_000 change")
	require.Len(t, s.Tenders, 3)
	require.Equal(t, posifacev1.TenderMethod_TENDER_METHOD_CASH, s.Tenders[0].Method)
	require.Equal(t, int64(60_000), s.Tenders[0].Received)
	require.Equal(t, kas, s.Tenders[0].AccountId)
	require.Equal(t, qris, s.Tenders[1].AccountId)
	require.Equal(t, qris, s.Tenders[2].AccountId)

	var ev events.SaleCompleted
	lastEvent(t, db, events.TopicSaleCompleted, &ev)
	require.Equal(t, "SPLIT", ev.PaymentSource)
	require.ElementsMatch(t, []events.AccountAmount{
		{AccountID: kas, Amount: 50_000},
		{AccountID: qris, Amount: 65_500},
	}, ev.Postings)

	// A refund pays each account back what it took.
	_, err = svc.RefundSale(ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: saleID, Reason: "salah pesan"}))
	require.NoError(t, err)
	var rf events.SaleRefunded
	lastEvent(t, db, events.TopicSaleRefunded, &rf)
	require.Zero(t, rf.Amount)
	require.ElementsMatch(t, []events.AccountAmount{
		{AccountID: kas, Amount: 50_000},
		{AccountID: qris, Amount: 65_500},
	}, rf.Postings)
}

// acceptance: RESTO-33
func TestCompleteSale_SplitPaymentRefusals(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	cash := posifacev1.TenderMethod_TENDER_METHOD_CASH
	qris := posifacev1.TenderMethod_TENDER_METHOD_QRIS

	// Not a restaurant: split payment is restaurant only.
	retailSale := cartOf(t, svc, ctx, db, ownerID, "sr-0", 10_000, 1)
	_, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: retailSale,
		Tenders: []*posifacev1.TenderInput{{Method: cash, Amount: 5_000}, {Method: qris, Amount: 5_000}}}))
	require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(err))
	require.Equal(t, "sale.split_not_available", tokenOf(err))

	restaurantShop(t, db, 0, common.CounterFlowPayFirst)
	saleID := cartOf(t, svc, ctx, db, ownerID, "sr-1", 10_000, 1)
	cases := []struct {
		name    string
		tenders []*posifacev1.TenderInput
		token   string
	}{
		{"sum short", []*posifacev1.TenderInput{{Method: cash, Amount: 4_000}, {Method: qris, Amount: 5_000}}, "sale.split_sum_mismatch"},
		{"two cash", []*posifacev1.TenderInput{{Method: cash, Amount: 5_000}, {Method: cash, Amount: 5_000}}, "sale.split_one_cash"},
		{"cash short", []*posifacev1.TenderInput{{Method: cash, Amount: 5_000, Received: 4_000}, {Method: qris, Amount: 5_000}}, "sale.paid_too_low"},
		{"no method", []*posifacev1.TenderInput{{Amount: 10_000}}, "sale.tender_invalid"},
	}
	for _, c := range cases {
		_, err := svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: saleID, Tenders: c.tenders}))
		require.Equal(t, c.token, tokenOf(err), c.name)
	}
	_, err = svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: saleID, IsCredit: true,
		Tenders: []*posifacev1.TenderInput{{Method: qris, Amount: 10_000}}}))
	require.Equal(t, "sale.split_with_credit", tokenOf(err))

	// Nothing was written by the refusals: no tenders, still a draft.
	var n int64
	require.NoError(t, db.Model(&model.SaleTender{}).Count(&n).Error)
	require.Zero(t, n)
	got, err := svc.GetSale(ctx, connect.NewRequest(&posifacev1.GetSaleRequest{Id: saleID}))
	require.NoError(t, err)
	require.Equal(t, posifacev1.SaleStatus_SALE_STATUS_DRAFT, got.Msg.Sale.Status)
}
