package shift_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// Closing counts the notes and the coins; expected = modal + cash sales +
// kas masuk - kas keluar - cash refunds; the difference is frozen on the
// shift and posted once to Keuangan as Selisih kas (ADJUSTMENT).
// acceptance: SHIFT-4
func TestCloseShift_CountExpectedDifference(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cashAccount(t)
	sh := e.open(t, 300_000)
	e.sell(t, sh.Id, 50_000, 2, cash())     // +100.000 cash
	e.sell(t, sh.Id, 30_000, 1, nonCash())  // non-cash: not in the drawer
	refunded := e.sell(t, sh.Id, 1_000, 1, cash())
	_, err := e.sales.RefundSale(e.ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: refunded.Id, Reason: "salah", ShiftId: sh.Id}))
	require.NoError(t, err)
	e.move(t, sh.Id, false, 45_000, "Beli es batu + gas")

	open := e.get(t, sh.Id)
	// 300.000 + 101.000 - 45.000 - 1.000
	require.Equal(t, int64(355_000), open.ExpectedCash)
	require.Equal(t, int64(1_000), open.CashRefunds)
	require.EqualValues(t, 1, open.RefundCount)

	res, err := e.svc.CloseShift(e.ctx, connect.NewRequest(&posifacev1.CloseShiftRequest{
		ShiftId: sh.Id,
		Count: []*posifacev1.CashCountLine{
			{Denomination: 100_000, Count: 3},
			{Denomination: 20_000, Count: 2},
			{Denomination: 5_000, Count: 0},
		},
		Coins: 5_500,
		Note:  "kurang",
	}))
	require.NoError(t, err)
	closed := res.Msg.Shift
	require.Equal(t, posifacev1.ShiftStatus_SHIFT_STATUS_CLOSED, closed.Status)
	require.Equal(t, int64(345_500), closed.CountedCash)
	require.Equal(t, int64(355_000), closed.ExpectedCash)
	require.Equal(t, int64(-9_500), closed.Difference)
	require.Len(t, closed.Count, 2) // the zero line is dropped
	require.Equal(t, int64(100_000), closed.Count[0].Denomination)
	require.NotZero(t, closed.ClosedAt)

	e.applyEvents(t)
	e.applyEvents(t)
	adj := e.entries(t, kas, "ADJUSTMENT")
	require.Len(t, adj, 1)
	require.Equal(t, int64(-9_500), adj[0].Amount)
	require.Contains(t, adj[0].Note, "Selisih kas Laci 1")
	require.Equal(t, sh.Id, *adj[0].ShiftID)

	_, err = e.svc.CloseShift(e.ctx, connect.NewRequest(&posifacev1.CloseShiftRequest{ShiftId: sh.Id}))
	requireToken(t, err, connect.CodeFailedPrecondition, "shift.not_open")
}

// A count that matches posts nothing; a bad count line is refused.
// acceptance: SHIFT-4
func TestCloseShift_NoDifferencePostsNothing(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cashAccount(t)
	sh := e.open(t, 100_000)
	_, err := e.svc.CloseShift(e.ctx, connect.NewRequest(&posifacev1.CloseShiftRequest{
		ShiftId: sh.Id, Count: []*posifacev1.CashCountLine{{Denomination: -1, Count: 1}}}))
	requireToken(t, err, connect.CodeInvalidArgument, "shift.count_invalid")
	res, err := e.svc.CloseShift(e.ctx, connect.NewRequest(&posifacev1.CloseShiftRequest{
		ShiftId: sh.Id, Count: []*posifacev1.CashCountLine{{Denomination: 50_000, Count: 2}}}))
	require.NoError(t, err)
	require.Zero(t, res.Msg.Shift.Difference)
	e.applyEvents(t)
	require.Empty(t, e.entries(t, kas, "ADJUSTMENT"))

	// The drawer opens again for the next shift.
	next := e.open(t, 100_000)
	require.NotEqual(t, sh.Id, next.Id)
}
