package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-72
func TestUpdateTable_RenameMoveAreaKeepBills(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dalam := e.area(t, "Dalam")
	teras := e.area(t, "Teras")
	tbl := e.table(t, dalam, "1", 2)
	e.table(t, dalam, "2", 2)
	e.open(t, tbl, 2)

	r, err := e.svc.UpdateTable(e.ctx, connect.NewRequest(&posifacev1.UpdateTableRequest{Id: tbl, AreaId: teras, Name: "T1", Seats: 6}))
	require.NoError(t, err)
	require.Equal(t, teras, r.Msg.Table.AreaId)
	require.Equal(t, "T1", r.Msg.Table.Name)
	require.Equal(t, int32(1), r.Msg.Table.BillCount, "a taken table keeps its bill")

	_, err = e.svc.UpdateTable(e.ctx, connect.NewRequest(&posifacev1.UpdateTableRequest{Id: tbl, Name: "2"}))
	require.Equal(t, "table.name_taken", tokenOf(err))
}
