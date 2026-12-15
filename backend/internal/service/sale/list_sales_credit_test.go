package sale_test

import (
	"sort"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: CREDIT-5
func TestListSales_PaymentStatusAndCustomerFilters(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	budi := seedCustomer(t, f.db, "Pak Budi")

	paidAtTill := f.cashSale(t, 1, f.customer)          // Ani, paid
	aniOwes := f.credit(t, 2, f.customer, 14, 0)         // Ani, owes 20_000
	budiLate := f.credit(t, 3, budi, 1, 5_000)           // Budi, owes 25_000, made overdue below
	aniSettled := f.credit(t, 1, f.customer, 14, 0)      // Ani, paid in full below
	require.NoError(t, f.db.Model(&model.Sale{}).Where("id = ?", budiLate.Id).Update("due_date", daysAgo(2)).Error)
	_, err := f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: aniSettled.Id, Amount: 10_000, PaymentSource: cash})
	require.NoError(t, err)

	list := func(st posifacev1.SalePaymentStatus, customerID string) []string {
		t.Helper()
		resp, err := f.svc.ListSales(f.ctx, connect.NewRequest(&posifacev1.ListSalesRequest{
			PaymentStatus: st, CustomerId: customerID, Limit: 100}))
		require.NoError(t, err)
		require.Equal(t, int32(len(resp.Msg.Sales)), resp.Msg.Total)
		ids := []string{}
		for _, s := range resp.Msg.Sales {
			ids = append(ids, s.Id)
		}
		sort.Strings(ids)

		// The summary honours the same filters (filter parity).
		sum, err := f.svc.GetSalesSummary(f.ctx, connect.NewRequest(&posifacev1.GetSalesSummaryRequest{
			PaymentStatus: st, CustomerId: customerID}))
		require.NoError(t, err)
		require.Equal(t, int64(len(ids)), sum.Msg.SaleCount)
		var owed int64
		for _, s := range resp.Msg.Sales {
			owed += s.Outstanding
		}
		require.Equal(t, owed, sum.Msg.Outstanding)
		return ids
	}
	ids := func(xs ...string) []string { sort.Strings(xs); return xs }

	unpaid := posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_UNPAID
	overdue := posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_OVERDUE
	paid := posifacev1.SalePaymentStatus_SALE_PAYMENT_STATUS_PAID

	require.Equal(t, ids(aniOwes.Id, budiLate.Id), list(unpaid, ""), "Belum lunas includes the overdue one")
	require.Equal(t, ids(budiLate.Id), list(overdue, ""))
	require.Equal(t, ids(paidAtTill.Id, aniSettled.Id), list(paid, ""))
	require.Equal(t, ids(paidAtTill.Id, aniOwes.Id, aniSettled.Id), list(0, f.customer))
	require.Equal(t, ids(aniOwes.Id), list(unpaid, f.customer))
	require.Empty(t, list(overdue, f.customer))

	// Statuses carried on the rows.
	got := map[string]posifacev1.SalePaymentStatus{}
	resp, err := f.svc.ListSales(f.ctx, connect.NewRequest(&posifacev1.ListSalesRequest{Limit: 100}))
	require.NoError(t, err)
	for _, s := range resp.Msg.Sales {
		got[s.Id] = s.PaymentStatus
	}
	require.Equal(t, overdue, got[budiLate.Id])
	require.Equal(t, unpaid, got[aniOwes.Id])
	require.Equal(t, paid, got[aniSettled.Id])
}
