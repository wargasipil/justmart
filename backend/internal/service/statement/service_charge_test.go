package statement_test

import (
	"context"
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// A restaurant's service charge (card R3) is the shop's income on its own
// line, "Pendapatan servis", not part of goods sales; a split bill reaches
// the accounts in full, so the books still balance with nothing outside.
// acceptance: RESTO-39
func TestStatements_ServiceChargeIsItsOwnIncomeLine(t *testing.T) {
	t.Parallel()
	s := newShop(t)
	require.NoError(t, common.SetBussinessType(context.Background(), s.db, common.BussinessTypeRestaurant))
	require.NoError(t, common.SetCheckoutSettings(context.Background(), s.db, 1000, common.CounterFlowPayFirst)) // 10%
	kas := s.cash(t, "Kas", 0)
	s.takings(t, kas)
	prod := s.product(t, "M1", 20_000)
	s.restock(t, s.supplier(t, "S1"), prod, 10, 8_000)

	id := s.draft(t, prod, 2, "") // 40_000 + 10% = 44_000
	_, err := s.sales.CompleteSale(s.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: id,
		Tenders: []*posifacev1.TenderInput{
			{Method: posifacev1.TenderMethod_TENDER_METHOD_CASH, Amount: 24_000, Received: 30_000},
			{Method: posifacev1.TenderMethod_TENDER_METHOD_QRIS, Amount: 20_000},
		}}))
	require.NoError(t, err)
	s.applyEvents(t)

	day := midnight(time.Now())
	r := s.statements(t, day, day.AddDate(0, 0, 1))
	requireBalanced(t, r)
	is := r.Income
	require.Equal(t, int64(40_000), is.GoodsSales)
	require.Equal(t, int64(4_000), is.ServiceCharges)
	require.Equal(t, int64(44_000), is.NetRevenue)
	require.Equal(t, int64(16_000), is.Cogs)
	require.Zero(t, r.Balance.CashOutside, "both tenders reached the account")
}
