package shift_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// A drawer is renamed; one with an open shift cannot be turned off.
// acceptance: SHIFT-1
func TestUpdateDrawer_RenameAndBusy(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	d := e.drawer(t)
	res, err := e.svc.UpdateDrawer(e.ctx, connect.NewRequest(&posifacev1.UpdateDrawerRequest{Id: d.Id, Name: "Kasir depan", Active: true}))
	require.NoError(t, err)
	require.Equal(t, "Kasir depan", res.Msg.Drawer.Name)

	e.open(t, 0)
	_, err = e.svc.UpdateDrawer(e.ctx, connect.NewRequest(&posifacev1.UpdateDrawerRequest{Id: d.Id, Name: "Kasir depan", Active: false}))
	requireToken(t, err, connect.CodeFailedPrecondition, "shift.drawer_busy")
	_, err = e.svc.UpdateDrawer(e.ctx, connect.NewRequest(&posifacev1.UpdateDrawerRequest{Id: "00000000-0000-4000-8000-000000000999", Name: "x", Active: true}))
	requireToken(t, err, connect.CodeNotFound, "shift.drawer_not_found")
}
