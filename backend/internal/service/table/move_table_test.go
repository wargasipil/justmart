package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-74
func TestMoveTable_BillsGoToAFreeTable(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	area := e.area(t, "Dalam")
	t4 := e.table(t, area, "4", 4)
	t9 := e.table(t, area, "9", 4)
	t2 := e.table(t, area, "2", 2)
	bill := e.open(t, t4, 5).Bills[0]
	e.add(t, e.ctx, bill.Id, e.dish(t, "nasi", 36_000), 2)
	e.open(t, t2, 2)

	_, err := e.svc.MoveTable(e.ctx, connect.NewRequest(&posifacev1.MoveTableRequest{FromTableId: t4, ToTableId: t2}))
	require.Equal(t, "table.not_free", tokenOf(err))

	r, err := e.svc.MoveTable(e.ctx, connect.NewRequest(&posifacev1.MoveTableRequest{FromTableId: t4, ToTableId: t9}))
	require.NoError(t, err)
	require.Equal(t, t9, r.Msg.Table.Id)
	require.Equal(t, int32(5), r.Msg.Table.GuestCount)
	require.Equal(t, int64(72_000), r.Msg.Table.Total)
	require.Empty(t, e.get(t, t4).Bills, "the old table is free")
	require.Equal(t, bill.Id, e.get(t, t9).Bills[0].Id)

	_, err = e.svc.MoveTable(e.ctx, connect.NewRequest(&posifacev1.MoveTableRequest{FromTableId: t4, ToTableId: t9}))
	require.Equal(t, "table.not_open", tokenOf(err))
}
