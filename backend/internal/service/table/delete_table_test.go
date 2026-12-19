package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-72
func TestDeleteTable_OnlyAFreeTable(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	dalam := e.area(t, "Dalam")
	tbl := e.table(t, dalam, "1", 2)
	e.open(t, tbl, 2)
	_, err := e.svc.DeleteTable(e.ctx, connect.NewRequest(&posifacev1.DeleteTableRequest{Id: tbl}))
	require.Equal(t, "table.has_open_bill", tokenOf(err))

	_, err = e.svc.CloseTable(e.ctx, connect.NewRequest(&posifacev1.CloseTableRequest{TableId: tbl}))
	require.NoError(t, err)
	_, err = e.svc.DeleteTable(e.ctx, connect.NewRequest(&posifacev1.DeleteTableRequest{Id: tbl}))
	require.NoError(t, err)
	// Gone from the floor, its name free again.
	e.table(t, dalam, "1", 2)
}
