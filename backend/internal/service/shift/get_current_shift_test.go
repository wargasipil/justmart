package shift_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// A till asks for its drawer: no shift at first; then the open shift with its
// live expected cash; after closing, the last close's count ("Shift lalu
// ditutup dengan ...") and "Wajib buka kasir".
// acceptance: SHIFT-2
func TestGetCurrentShift_OpenThenLastClosed(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	res, err := e.svc.GetCurrentShift(e.ctx, connect.NewRequest(&posifacev1.GetCurrentShiftRequest{}))
	require.NoError(t, err)
	require.Nil(t, res.Msg.Shift)
	require.Nil(t, res.Msg.LastClosed)
	require.False(t, res.Msg.RequireShift)

	sh := e.open(t, 300_000)
	e.sell(t, sh.Id, 20_000, 1, cash())
	res, err = e.svc.GetCurrentShift(e.ctx, connect.NewRequest(&posifacev1.GetCurrentShiftRequest{DrawerId: res.Msg.Drawer.Id}))
	require.NoError(t, err)
	require.Equal(t, sh.Id, res.Msg.Shift.Id)
	require.Equal(t, int64(320_000), res.Msg.Shift.ExpectedCash)
	require.Equal(t, sh.Id, res.Msg.Drawer.OpenShiftId)

	_, err = e.svc.CloseShift(e.ctx, connect.NewRequest(&posifacev1.CloseShiftRequest{ShiftId: sh.Id, Coins: 320_000}))
	require.NoError(t, err)
	require.NoError(t, common.SetRequireShift(e.ctx, e.db, true))
	res, err = e.svc.GetCurrentShift(e.ctx, connect.NewRequest(&posifacev1.GetCurrentShiftRequest{DrawerId: res.Msg.Drawer.Id}))
	require.NoError(t, err)
	require.Nil(t, res.Msg.Shift)
	require.Equal(t, int64(320_000), res.Msg.LastClosed.CountedCash)
	require.NotEmpty(t, res.Msg.LastClosed.ClosedByName)
	require.True(t, res.Msg.RequireShift)
}
