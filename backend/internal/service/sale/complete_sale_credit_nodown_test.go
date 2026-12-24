package sale_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/config"
	"github.com/justmart/backend/internal/events"
)

// Tempo without uang muka (card CU1): the Kasir sends no payment source and
// nothing paid when the down payment is empty or 0. The sale completes, the
// whole total is owed, and no money lands in Kas & bank at the sale.
// acceptance: CREDIT-22
func TestCompleteSale_CreditWithZeroDownPaymentNeedsNoPaymentSource(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	for _, req := range []*posifacev1.CompleteSaleRequest{
		// "empty": the down payment field left blank (the wire default)
		{IsCredit: true, DueDate: dateIn(14)},
		// "0": typed as zero, payment source + paid sent as UNSPECIFIED / 0
		{IsCredit: true, DueDate: dateIn(14), DownPayment: 0, PaidAmount: 0,
			PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_UNSPECIFIED},
	} {
		req.SaleId = f.draft(t, 3, f.customer) // 30_000
		resp, err := f.svc.CompleteSale(f.ctx, connect.NewRequest(req))
		require.NoError(t, err)
		sale := resp.Msg.Sale
		require.Equal(t, posifacev1.SaleStatus_SALE_STATUS_COMPLETED, sale.Status)
		require.True(t, sale.IsCredit)
		require.Equal(t, posifacev1.PaymentSource_PAYMENT_SOURCE_UNSPECIFIED, sale.PaymentSource)
		require.Equal(t, int64(0), sale.PaidAmount, "nothing paid")
		require.Equal(t, int64(0), sale.DownPayment)
		require.Equal(t, int64(0), sale.SettledAmount)
		require.Equal(t, int64(30_000), sale.Outstanding, "the whole total is owed")
		require.Equal(t, posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_UNPAID, sale.PaymentStatus)

		var ev events.SaleCompleted
		lastEvent(t, f.db, events.TopicSaleCompleted, &ev)
		require.Equal(t, int64(0), ev.Amount, "no money taken at the sale")
	}
	f.applyFinance(t)
	require.Empty(t, f.entries(t, f.kas), "no Kas & bank entry at the sale")
	require.Equal(t, int64(0), f.balance(t, f.kas))
}

// A Tempo receipt says what was paid now and what is still owed: "Uang muka
// Rp 0" with no down payment (never "Bayar (?)"), "Sisa" and the due date;
// a cash down payment gives its change against the down payment.
// acceptance: CREDIT-24
func TestPrintReceipt_TempoPrintsDownPaymentAndOwed(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	fake := &fakePusher{}
	f.svc.SetConnector(config.Connector{Mode: "connector"}, fake)
	due := time.Now().AddDate(0, 0, 14).Format("02-01-2006")

	print := func(id string) string {
		t.Helper()
		_, err := f.svc.PrintReceipt(f.ctx, connect.NewRequest(&posifacev1.PrintReceiptRequest{SaleId: id}))
		require.NoError(t, err)
		require.True(t, fake.called)
		return string(fake.payload)
	}

	none := f.credit(t, 2, f.customer, 14, 0) // 20_000, no down payment
	out := print(none.Id)
	require.Contains(t, out, "Uang muka")
	require.Regexp(t, `Uang muka\s+Rp 0\b`, out)
	require.Regexp(t, `Sisa\s+Rp 20\.000`, out)
	require.Regexp(t, `Jatuh tempo\s+`+due, out)
	require.NotContains(t, out, "Bayar (")
	require.NotContains(t, out, "Kembali")

	// 5_000 down, 10_000 handed over in cash: change 5_000, 25_000 owed.
	id := f.draft(t, 3, f.customer)
	_, err := f.svc.CompleteSale(f.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: id, IsCredit: true, DueDate: dateIn(14), DownPayment: 5_000, PaymentSource: cash, PaidAmount: 10_000}))
	require.NoError(t, err)
	out = print(id)
	require.Regexp(t, `Uang muka \(Tunai\)\s+Rp 5\.000`, out)
	require.Regexp(t, `Kembali\s+Rp 5\.000`, out)
	require.Regexp(t, `Sisa\s+Rp 25\.000`, out)

	// Once paid off, a reprint owes nothing.
	_, err = f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: none.Id, Amount: 20_000, PaymentSource: cash})
	require.NoError(t, err)
	require.Regexp(t, `Sisa\s+Rp 0\b`, print(none.Id))
}
