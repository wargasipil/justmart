package sale_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/events"
)

// acceptance: CREDIT-9
func TestRefundSale_CreditPaysBackOnlyWhatWasReceived(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	bca := f.bank(t, "BCA")
	sale := f.credit(t, 4, f.customer, 30, 5_000) // total 40_000
	got, err := f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: sale.Id, Amount: 12_000, AccountId: bca})
	require.NoError(t, err)
	payID := got.Payments[0].Id
	f.applyFinance(t)
	require.Equal(t, int64(5_000), f.balance(t, f.kas))
	require.Equal(t, int64(12_000), f.balance(t, bca))

	resp, err := f.svc.RefundSale(f.ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: sale.Id, Reason: "batal", Restock: true}))
	require.NoError(t, err)
	r := resp.Msg.Sale
	require.Equal(t, posifacev1.SaleStatus_SALE_STATUS_REFUNDED, r.Status)
	require.Zero(t, r.Outstanding, "what was never paid is no longer owed")
	require.Equal(t, posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_UNSPECIFIED, r.PaymentStatus)
	require.Equal(t, int64(40_000), r.RefundAmount, "the revenue the refund takes back")
	require.Equal(t, int64(17_000), r.SettledAmount, "what was paid back")

	var ev events.SaleRefunded
	lastEvent(t, f.db, events.TopicSaleRefunded, &ev)
	require.Equal(t, f.kas, ev.AccountID)
	require.Equal(t, int64(5_000), ev.Amount, "the down payment, out of the takings account")
	require.Equal(t, []events.SalePaymentRefunded{{SalePaymentID: payID, AccountID: bca, Amount: 12_000}}, ev.Payments)

	f.applyFinance(t)
	require.Zero(t, f.balance(t, f.kas))
	require.Zero(t, f.balance(t, bca), "the payment goes back out of the account it came into")
	bcaEntries := f.entries(t, bca)
	require.Len(t, bcaEntries, 2)
	require.Equal(t, "SALE_REFUND", bcaEntries[1].Kind)
	require.Equal(t, payID, *bcaEntries[1].SalePaymentID)

	// Nothing more can be received on it.
	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: sale.Id, Amount: 1_000, AccountId: bca})
	requireToken(t, err, connect.CodeFailedPrecondition, "sale.not_credit_open")
}

// acceptance: CREDIT-9
func TestRefundSale_UnpaidCreditPaysNothingBack(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	sale := f.credit(t, 1, f.customer, 30, 0)
	_, err := f.svc.RefundSale(f.ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: sale.Id}))
	require.NoError(t, err)
	var ev events.SaleRefunded
	lastEvent(t, f.db, events.TopicSaleRefunded, &ev)
	require.Zero(t, ev.Amount)
	require.Empty(t, ev.Payments)
	f.applyFinance(t)
	require.Empty(t, f.entries(t, f.kas))
}
