package sale_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// acceptance: CREDIT-11
func TestGetReceivablesSummary_AgingAsOfAndCustomers(t *testing.T) {
	t.Parallel()
	f := newCreditFixture(t)
	budi := seedCustomer(t, f.db, "Pak Budi")
	setDue := func(id, due string) {
		require.NoError(t, f.db.Model(&model.Sale{}).Where("id = ?", id).Update("due_date", due).Error)
	}

	a := f.credit(t, 2, f.customer, 5, 0) // Ani 20_000, 10 days old
	f.backdate(t, a.Id, 10)
	b := f.credit(t, 3, budi, 5, 5_000) // Budi 30_000 - 5_000 down, 45 days old, due 15 days ago
	f.backdate(t, b.Id, 45)
	setDue(b.Id, daysAgo(15))
	_, err := f.receive(t, &posifacev1.ReceiveSalePaymentRequest{SaleId: b.Id, Amount: 10_000, PaymentSource: cash})
	require.NoError(t, err)
	c := f.credit(t, 1, f.customer, 5, 0) // Ani 10_000, 100 days old, due 70 days ago
	f.backdate(t, c.Id, 100)
	setDue(c.Id, daysAgo(70))
	d := f.credit(t, 1, budi, 30, 0) // Budi 10_000, refunded today, 50 days old
	_, err = f.svc.RefundSale(f.ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: d.Id}))
	require.NoError(t, err)
	f.backdate(t, d.Id, 50)
	f.cashSale(t, 1, f.customer) // paid at the till: never a receivable

	get := func(req *posifacev1.GetReceivablesSummaryRequest) *posifacev1.GetReceivablesSummaryResponse {
		t.Helper()
		resp, err := f.svc.GetReceivablesSummary(f.ctx, connect.NewRequest(req))
		require.NoError(t, err)
		return resp.Msg
	}
	aging := func(r *posifacev1.GetReceivablesSummaryResponse) []int64 {
		out := []int64{}
		for _, b := range r.Aging {
			out = append(out, b.Amount)
		}
		return out
	}

	now := get(&posifacev1.GetReceivablesSummaryRequest{})
	require.Equal(t, int64(45_000), now.Outstanding)
	require.Equal(t, int64(25_000), now.Overdue)
	require.Equal(t, int64(3), now.SaleCount)
	require.Equal(t, []int64{20_000, 15_000, 0, 10_000}, aging(now))
	require.Equal(t, int32(0), now.Aging[0].FromDays)
	require.Equal(t, int32(30), now.Aging[0].ToDays)
	require.Equal(t, int32(0), now.Aging[3].ToDays, "over 90 is open-ended")
	require.Equal(t, int32(2), now.TotalCustomers)
	require.Equal(t, "Bu Ani", now.Customers[0].CustomerName, "largest first")
	require.Equal(t, int64(30_000), now.Customers[0].Outstanding)
	require.Equal(t, int64(10_000), now.Customers[0].Overdue)
	require.Equal(t, int64(2), now.Customers[0].SaleCount)
	require.Equal(t, daysAgo(70), now.Customers[0].OldestDueDate)
	require.Equal(t, int64(15_000), now.Customers[1].Outstanding)

	// As of 20 days ago: Ani's newest sale did not exist yet, Budi's payment
	// had not been made, the refunded sale was still owed, and Budi was not
	// yet late.
	then := get(&posifacev1.GetReceivablesSummaryRequest{AsOfUnix: time.Now().AddDate(0, 0, -20).Unix()})
	require.Equal(t, int64(45_000), then.Outstanding)
	require.Equal(t, int64(10_000), then.Overdue)
	require.Equal(t, []int64{35_000, 0, 10_000, 0}, aging(then))

	one := get(&posifacev1.GetReceivablesSummaryRequest{CustomerId: f.customer})
	require.Equal(t, int64(30_000), one.Outstanding)
	require.Len(t, one.Customers, 1)

	page := get(&posifacev1.GetReceivablesSummaryRequest{Limit: 1, Offset: 1})
	require.Equal(t, int32(2), page.TotalCustomers)
	require.Len(t, page.Customers, 1)
	require.Equal(t, budi, page.Customers[0].CustomerId)

	none := get(&posifacev1.GetReceivablesSummaryRequest{WarehouseId: "00000000-0000-4000-8000-000000000777"})
	require.Zero(t, none.Outstanding)
	require.Empty(t, none.Customers)
}
