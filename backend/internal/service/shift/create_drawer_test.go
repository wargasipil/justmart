package shift_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// A drawer name is unique per warehouse, case-insensitively; empty is refused.
// acceptance: SHIFT-1
func TestCreateDrawer_UniqueName(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	res, err := e.svc.CreateDrawer(e.ctx, connect.NewRequest(&posifacev1.CreateDrawerRequest{Name: "  Laci Depan "}))
	require.NoError(t, err)
	require.Equal(t, "Laci Depan", res.Msg.Drawer.Name)
	require.True(t, res.Msg.Drawer.Active)

	_, err = e.svc.CreateDrawer(e.ctx, connect.NewRequest(&posifacev1.CreateDrawerRequest{Name: "laci depan"}))
	requireToken(t, err, connect.CodeAlreadyExists, "shift.drawer_name_taken")
	_, err = e.svc.CreateDrawer(e.ctx, connect.NewRequest(&posifacev1.CreateDrawerRequest{Name: " "}))
	requireToken(t, err, connect.CodeInvalidArgument, "shift.drawer_name_required")
}
