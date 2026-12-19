package shift_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// A warehouse with no drawer gets "Laci 1" on first ask; the list pages and
// hides drawers that are off unless asked.
// acceptance: SHIFT-1
func TestListDrawers_DefaultLaciAndPaging(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	res, err := e.svc.ListDrawers(e.ctx, connect.NewRequest(&posifacev1.ListDrawersRequest{}))
	require.NoError(t, err)
	require.EqualValues(t, 1, res.Msg.Total)
	require.Equal(t, "Laci 1", res.Msg.Drawers[0].Name)

	// Asking again makes no second one.
	_, err = e.svc.CreateDrawer(e.ctx, connect.NewRequest(&posifacev1.CreateDrawerRequest{Name: "Laci 2"}))
	require.NoError(t, err)
	off, err := e.svc.CreateDrawer(e.ctx, connect.NewRequest(&posifacev1.CreateDrawerRequest{Name: "Laci lama"}))
	require.NoError(t, err)
	_, err = e.svc.UpdateDrawer(e.ctx, connect.NewRequest(&posifacev1.UpdateDrawerRequest{Id: off.Msg.Drawer.Id, Name: "Laci lama", Active: false}))
	require.NoError(t, err)

	res, err = e.svc.ListDrawers(e.ctx, connect.NewRequest(&posifacev1.ListDrawersRequest{Limit: 1}))
	require.NoError(t, err)
	require.EqualValues(t, 2, res.Msg.Total)
	require.Len(t, res.Msg.Drawers, 1)
	res, err = e.svc.ListDrawers(e.ctx, connect.NewRequest(&posifacev1.ListDrawersRequest{IncludeInactive: true}))
	require.NoError(t, err)
	require.EqualValues(t, 3, res.Msg.Total)
}
