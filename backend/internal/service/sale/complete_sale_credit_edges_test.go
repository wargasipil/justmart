package sale_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// Card TP1: Tempo with no uang muka always goes through, whatever payment
// source the till sends with it, and "the down payment must be below the
// total" is only for a real down payment of the total or more. A sale of Rp 0
// cannot be Tempo, and says so with its own error.
// acceptance: CREDIT-25
func TestCompleteSale_CreditZeroDownAndTheTotalEdges(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)

	// Uang muka 0 with every payment source a till may still send (an older
	// build sends the Tunai / Non-tunai pick and what was typed under Bayar).
	for _, req := range []*posifacev1.CompleteSaleRequest{
		{DownPayment: 0, PaymentSource: cash, PaidAmount: 0},
		{DownPayment: 0, PaymentSource: cash, PaidAmount: 50_000},
		{DownPayment: 0, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_NON_CASH},
		{DownPayment: 0},
	} {
		req.SaleId, req.IsCredit, req.DueDate = f.draft(t, 2, f.customer), true, dateIn(30) // 20_000
		resp, err := f.svc.CompleteSale(f.ctx, connect.NewRequest(req))
		require.NoError(t, err, "uang muka 0 with source %v paid %d", req.PaymentSource, req.PaidAmount)
		require.Equal(t, posifacev1.SaleStatus_SALE_STATUS_COMPLETED, resp.Msg.Sale.Status)
		require.Equal(t, int64(0), resp.Msg.Sale.DownPayment)
		require.Equal(t, int64(20_000), resp.Msg.Sale.Outstanding, "the whole total is owed")
	}

	// One rupiah below the total is still Tempo; the total itself is not.
	id := f.draft(t, 2, f.customer)
	try := func(id string, down int64) error {
		_, err := f.svc.CompleteSale(f.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
			SaleId: id, IsCredit: true, DueDate: dateIn(30), DownPayment: down, PaymentSource: cash, PaidAmount: down}))
		return err
	}
	dpi := saleErrOf(t, try(id, 20_000), "sale.credit_down_payment_invalid").GetCreditDownPaymentInvalid()
	require.Equal(t, int64(20_000), dpi.GetDownPaymentAmount())
	require.Equal(t, int64(20_000), dpi.GetTotalAmount())
	require.NoError(t, try(id, 19_999))
	require.Equal(t, int64(1), f.get(t, id).Outstanding)

	// A sale of Rp 0 (the whole cart discounted away) cannot be Tempo, with
	// or without a down payment, and it is not told about the down payment.
	zero := f.draft(t, 1, f.customer)
	_, err := f.svc.SetCartDiscount(f.ctx, connect.NewRequest(&posifacev1.SetCartDiscountRequest{
		SaleId: zero, DiscountType: "FIXED", DiscountValue: 10_000}))
	require.NoError(t, err)
	require.Equal(t, int64(0), f.get(t, zero).Total)
	for _, down := range []int64{0, 5_000} {
		se := saleErrOf(t, try(zero, down), "sale.credit_total_zero")
		require.NotNil(t, se.GetCreditTotalZero())
		require.Equal(t, connect.CodeFailedPrecondition, connect.CodeOf(try(zero, down)))
	}
	require.Equal(t, posifacev1.SaleStatus_SALE_STATUS_DRAFT, f.get(t, zero).Status, "the sale stays a draft")
	// Paid in full instead (Rp 0 in cash), it completes.
	_, err = f.svc.CompleteSale(f.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: zero, PaymentSource: cash}))
	require.NoError(t, err)
}
