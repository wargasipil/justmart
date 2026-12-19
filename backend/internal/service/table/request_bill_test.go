package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-79
func TestRequestBill_ShowsOnTheTable(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	tbl := e.table(t, e.area(t, "Dalam"), "4", 4)
	bill := e.open(t, tbl, 2).Bills[0]
	_, waiterCtx := e.waiter(t)
	r, err := e.svc.RequestBill(waiterCtx, connect.NewRequest(&posifacev1.RequestBillRequest{SaleId: bill.Id}))
	require.NoError(t, err)
	first := r.Msg.Bill.BillRequestedAt
	require.NotZero(t, first)
	require.True(t, e.get(t, tbl).Table.BillRequested)
	r, err = e.svc.RequestBill(e.ctx, connect.NewRequest(&posifacev1.RequestBillRequest{SaleId: bill.Id}))
	require.NoError(t, err)
	require.Equal(t, first, r.Msg.Bill.BillRequestedAt, "asking again keeps the first time")

	// Only a table's bill.
	cart, err := e.sales.StartSale(e.ctx, connect.NewRequest(&posifacev1.StartSaleRequest{}))
	require.NoError(t, err)
	_, err = e.svc.RequestBill(e.ctx, connect.NewRequest(&posifacev1.RequestBillRequest{SaleId: cart.Msg.Sale.Id}))
	require.Equal(t, "table.not_a_table_bill", tokenOf(err))
}
