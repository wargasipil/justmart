package shift_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// One open shift per drawer; the opening cash cannot be negative; an
// inactive drawer cannot be opened.
// acceptance: SHIFT-2
func TestOpenShift_OnePerDrawer(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	sh := e.open(t, 300_000)
	require.Equal(t, posifacev1.ShiftStatus_SHIFT_STATUS_OPEN, sh.Status)
	require.Equal(t, int64(300_000), sh.OpeningCash)
	require.Equal(t, int64(300_000), sh.ExpectedCash)
	require.Equal(t, "Laci 1", sh.DrawerName)
	require.Equal(t, e.ownerID, sh.OpenedById)

	d := e.drawer(t)
	_, err := e.svc.OpenShift(e.ctx, connect.NewRequest(&posifacev1.OpenShiftRequest{DrawerId: d.Id}))
	requireToken(t, err, connect.CodeAlreadyExists, "shift.drawer_busy")

	other, err := e.svc.CreateDrawer(e.ctx, connect.NewRequest(&posifacev1.CreateDrawerRequest{Name: "Laci 2"}))
	require.NoError(t, err)
	_, err = e.svc.OpenShift(e.ctx, connect.NewRequest(&posifacev1.OpenShiftRequest{DrawerId: other.Msg.Drawer.Id, OpeningCash: -1}))
	requireToken(t, err, connect.CodeInvalidArgument, "shift.amount_invalid")
	_, err = e.svc.UpdateDrawer(e.ctx, connect.NewRequest(&posifacev1.UpdateDrawerRequest{Id: other.Msg.Drawer.Id, Name: "Laci 2", Active: false}))
	require.NoError(t, err)
	_, err = e.svc.OpenShift(e.ctx, connect.NewRequest(&posifacev1.OpenShiftRequest{DrawerId: other.Msg.Drawer.Id}))
	requireToken(t, err, connect.CodeFailedPrecondition, "shift.drawer_inactive")
}
