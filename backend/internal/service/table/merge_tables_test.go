package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-74
func TestMergeTables_DishesJoinTheFirstBill(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	area := e.area(t, "Dalam")
	t4 := e.table(t, area, "4", 4)
	t5 := e.table(t, area, "5", 4)
	t6 := e.table(t, area, "6", 4)
	nasi := e.dish(t, "nasi", 36_000)
	teh := e.dish(t, "teh", 18_000)
	a := e.open(t, t4, 2).Bills[0]
	e.add(t, e.ctx, a.Id, nasi, 1)
	b := e.open(t, t5, 3).Bills[0]
	e.add(t, e.ctx, b.Id, teh, 2)
	_, err := e.sales.SendSale(e.ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: b.Id}))
	require.NoError(t, err)

	_, err = e.svc.MergeTables(e.ctx, connect.NewRequest(&posifacev1.MergeTablesRequest{FromTableId: t5, IntoTableId: t6}))
	require.Equal(t, "table.not_open", tokenOf(err), "merging needs two taken tables")

	r, err := e.svc.MergeTables(e.ctx, connect.NewRequest(&posifacev1.MergeTablesRequest{FromTableId: t5, IntoTableId: t4}))
	require.NoError(t, err)
	require.Len(t, r.Msg.Bills, 1)
	m := r.Msg.Bills[0]
	require.Equal(t, a.Id, m.Id)
	require.Equal(t, int32(5), m.GuestCount, "the guests add up")
	require.Equal(t, int64(72_000), m.Total)
	require.NotZero(t, m.SentAt, "dishes the kitchen had keep the bill an open order")
	for _, it := range m.Items {
		if it.ProductId == teh {
			require.Equal(t, int32(2), it.FiredQty, "what the kitchen had moves with the dish")
		}
	}
	require.Empty(t, e.get(t, t5).Bills, "the other table is free")
}
