package shift_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// The history lists the warehouse's shifts newest first, filters by status
// and closing time, and counts each shift's sales.
// acceptance: SHIFT-6
func TestListShifts_HistoryAndFilters(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	first := e.open(t, 0)
	e.sell(t, first.Id, 5_000, 1, cash())
	_, err := e.svc.CloseShift(e.ctx, connect.NewRequest(&posifacev1.CloseShiftRequest{ShiftId: first.Id, Coins: 4_000}))
	require.NoError(t, err)
	second := e.open(t, 10_000)

	res, err := e.svc.ListShifts(e.ctx, connect.NewRequest(&posifacev1.ListShiftsRequest{}))
	require.NoError(t, err)
	require.EqualValues(t, 2, res.Msg.Total)
	require.Equal(t, second.Id, res.Msg.Shifts[0].Id)
	require.Equal(t, int64(10_000), res.Msg.Shifts[0].ExpectedCash)
	require.EqualValues(t, 1, res.Msg.Shifts[1].SaleCount)
	require.Equal(t, int64(-1_000), res.Msg.Shifts[1].Difference)

	res, err = e.svc.ListShifts(e.ctx, connect.NewRequest(&posifacev1.ListShiftsRequest{
		Status: posifacev1.ShiftStatus_SHIFT_STATUS_CLOSED, ClosedFrom: time.Now().Add(-time.Hour).Unix(), AllWarehouses: true}))
	require.NoError(t, err)
	require.EqualValues(t, 1, res.Msg.Total)
	require.Equal(t, first.Id, res.Msg.Shifts[0].Id)

	res, err = e.svc.ListShifts(e.ctx, connect.NewRequest(&posifacev1.ListShiftsRequest{
		Status: posifacev1.ShiftStatus_SHIFT_STATUS_CLOSED, ClosedTo: time.Now().Add(-time.Hour).Unix()}))
	require.NoError(t, err)
	require.Zero(t, res.Msg.Total)
}
