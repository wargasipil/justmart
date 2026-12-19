package table_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// acceptance: RESTO-79
func TestSetGuests_OnATakenTable(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	tbl := e.table(t, e.area(t, "Dalam"), "1", 4)
	_, err := e.svc.SetGuests(e.ctx, connect.NewRequest(&posifacev1.SetGuestsRequest{TableId: tbl, GuestCount: 2}))
	require.Equal(t, "table.not_open", tokenOf(err))

	e.open(t, tbl, 2)
	r, err := e.svc.SetGuests(e.ctx, connect.NewRequest(&posifacev1.SetGuestsRequest{TableId: tbl, GuestCount: 6}))
	require.NoError(t, err)
	require.Equal(t, int32(6), r.Msg.Table.GuestCount)
}
