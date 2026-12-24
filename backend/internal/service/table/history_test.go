package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/history"
)

// Riwayat of a table's bill (card HS1): opened, bill asked for, moved,
// split, merged, each by whoever did it.

func (e env) events(t *testing.T, saleID string) []string {
	t.Helper()
	r, err := e.sales.ListSaleEvents(e.ctx, connect.NewRequest(&posifacev1.ListSaleEventsRequest{SaleId: saleID, Limit: 100}))
	require.NoError(t, err)
	out := make([]string, len(r.Msg.Events))
	for i, ev := range r.Msg.Events {
		out[len(out)-1-i] = ev.Action
		require.Equal(t, e.ownerID, ev.ActorUserId)
	}
	return out
}

// acceptance: HIST-18
func TestHistory_TableBillActions(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	area := e.area(t, "Dalam")
	t1 := e.table(t, area, "1", 4)
	t2 := e.table(t, area, "2", 4)
	t3 := e.table(t, area, "3", 4)
	nasi := e.dish(t, "nasi", 30_000)
	a := e.open(t, t1, 2).Bills[0]
	e.add(t, e.ctx, a.Id, nasi, 2)
	_, err := e.svc.RequestBill(e.ctx, connect.NewRequest(&posifacev1.RequestBillRequest{SaleId: a.Id}))
	require.NoError(t, err)
	_, err = e.svc.MoveTable(e.ctx, connect.NewRequest(&posifacev1.MoveTableRequest{FromTableId: t1, ToTableId: t2}))
	require.NoError(t, err)
	_, err = e.svc.SplitEqual(e.ctx, connect.NewRequest(&posifacev1.SplitEqualRequest{SaleId: a.Id, Parts: 2}))
	require.NoError(t, err)
	b := e.open(t, t3, 1).Bills[0]
	e.add(t, e.ctx, b.Id, nasi, 1)
	_, err = e.svc.MergeTables(e.ctx, connect.NewRequest(&posifacev1.MergeTablesRequest{FromTableId: t3, IntoTableId: t2}))
	require.NoError(t, err)
	require.Equal(t, []string{history.SaleTableOpened, history.SaleBillRequested, history.SaleTableMoved, history.SaleSplit, history.SaleMerged},
		e.events(t, a.Id))
}
