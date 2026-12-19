package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-75
func TestSplitBill_PerMenuAndPerPortion(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	tbl := e.table(t, e.area(t, "Dalam"), "4", 4)
	nasi := e.dish(t, "nasi", 36_000)
	teh := e.dish(t, "teh", 18_000)
	ayam := e.dish(t, "ayam", 27_000)
	a := e.open(t, tbl, 4).Bills[0]
	e.add(t, e.ctx, a.Id, nasi, 2)
	e.add(t, e.ctx, a.Id, teh, 3)
	s := e.add(t, e.ctx, a.Id, ayam, 1)
	_, err := e.sales.SendSale(e.ctx, connect.NewRequest(&posifacev1.SendSaleRequest{SaleId: a.Id}))
	require.NoError(t, err)
	line := map[string]string{}
	for _, it := range s.Items {
		line[it.ProductId] = it.Id
	}

	// One portion of Nasi, the whole Ayam, to a new bill B.
	r, err := e.svc.SplitBill(e.ctx, connect.NewRequest(&posifacev1.SplitBillRequest{SaleId: a.Id, Lines: []*posifacev1.SplitLine{
		{ItemId: line[nasi], Qty: 1}, {ItemId: line[ayam], Qty: 1},
	}}))
	require.NoError(t, err)
	require.Len(t, r.Msg.Bills, 2)
	billA, billB := r.Msg.Bills[0], r.Msg.Bills[1]
	require.Equal(t, "A", billA.BillLabel)
	require.Equal(t, "B", billB.BillLabel)
	require.Equal(t, int64(36_000+54_000), billA.Total)
	require.Equal(t, int64(36_000+27_000), billB.Total)
	require.Equal(t, tbl, billB.TableId, "split bills stay on the table")
	require.NotZero(t, billB.SentAt)
	for _, it := range billB.Items {
		require.Equal(t, it.Qty, it.FiredQty, "the kitchen had them: nothing is ticketed twice")
	}
	tb := e.get(t, tbl).Table
	require.Equal(t, int32(2), tb.BillCount)
	require.Equal(t, int64(153_000), tb.Total)

	// A teh more onto the existing bill B.
	r, err = e.svc.SplitBill(e.ctx, connect.NewRequest(&posifacev1.SplitBillRequest{SaleId: billA.Id, IntoSaleId: billB.Id, Lines: []*posifacev1.SplitLine{{ItemId: line[teh], Qty: 1}}}))
	require.NoError(t, err)
	require.Equal(t, int32(3), qtyOf(r.Msg.Bills[0]))
	require.Equal(t, int32(3), qtyOf(r.Msg.Bills[1]))

	// Taking everything off is no split; too many portions are refused.
	_, err = e.svc.SplitBill(e.ctx, connect.NewRequest(&posifacev1.SplitBillRequest{SaleId: billB.Id, Lines: []*posifacev1.SplitLine{
		{ItemId: r.Msg.Bills[1].Items[0].Id, Qty: r.Msg.Bills[1].Items[0].Qty},
		{ItemId: r.Msg.Bills[1].Items[1].Id, Qty: r.Msg.Bills[1].Items[1].Qty},
		{ItemId: r.Msg.Bills[1].Items[2].Id, Qty: r.Msg.Bills[1].Items[2].Qty},
	}}))
	require.Equal(t, "table.split_all", tokenOf(err))
	_, err = e.svc.SplitBill(e.ctx, connect.NewRequest(&posifacev1.SplitBillRequest{SaleId: billA.Id, Lines: []*posifacev1.SplitLine{{ItemId: line[teh], Qty: 9}}}))
	require.Equal(t, "table.split_qty_invalid", tokenOf(err))
}
