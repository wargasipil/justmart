package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-72
func TestCreateTable_InAnAreaUniqueName(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dalam := e.area(t, "Dalam")
	teras := e.area(t, "Teras")
	r, err := e.svc.CreateTable(e.ctx, connect.NewRequest(&posifacev1.CreateTableRequest{AreaId: dalam, Name: "4", Seats: 4}))
	require.NoError(t, err)
	require.Equal(t, "4", r.Msg.Table.Name)
	require.Equal(t, int32(4), r.Msg.Table.Seats)
	require.Zero(t, r.Msg.Table.BillCount, "a new table is free")

	// One "4" per outlet, whatever the area.
	_, err = e.svc.CreateTable(e.ctx, connect.NewRequest(&posifacev1.CreateTableRequest{AreaId: teras, Name: "4"}))
	require.Equal(t, "table.name_taken", tokenOf(err))
	_, err = e.svc.CreateTable(e.ctx, connect.NewRequest(&posifacev1.CreateTableRequest{AreaId: teras, Name: "5", Seats: 100}))
	require.Equal(t, "table.seats_invalid", tokenOf(err))
	_, err = e.svc.CreateTable(e.ctx, connect.NewRequest(&posifacev1.CreateTableRequest{AreaId: "", Name: "6"}))
	require.Equal(t, "table.area_not_found", tokenOf(err))
}
