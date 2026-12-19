package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-72
func TestDeleteArea_OnlyWhenEmpty(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dalam := e.area(t, "Dalam")
	tbl := e.table(t, dalam, "1", 2)
	_, err := e.svc.DeleteArea(e.ctx, connect.NewRequest(&posifacev1.DeleteAreaRequest{Id: dalam}))
	require.Equal(t, "table.area_not_empty", tokenOf(err))

	_, err = e.svc.DeleteTable(e.ctx, connect.NewRequest(&posifacev1.DeleteTableRequest{Id: tbl}))
	require.NoError(t, err)
	_, err = e.svc.DeleteArea(e.ctx, connect.NewRequest(&posifacev1.DeleteAreaRequest{Id: dalam}))
	require.NoError(t, err)
	floor, err := e.svc.GetFloor(e.ctx, connect.NewRequest(&posifacev1.GetFloorRequest{}))
	require.NoError(t, err)
	require.Empty(t, floor.Msg.Areas)
	// The name is free again.
	e.area(t, "Dalam")
}
