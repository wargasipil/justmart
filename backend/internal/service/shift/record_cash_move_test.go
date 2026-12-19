package shift_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// Kas masuk / keluar move the expected cash and go to Keuangan on the
// warehouse's cash account (INCOME "Kas masuk laci" / EXPENSE "Kas keluar
// laci"), once each; "Untuk" is required and the shift must be open.
// acceptance: SHIFT-3
func TestRecordCashMove_ExpectedAndKeuangan(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	kas := e.cashAccount(t)
	sh := e.open(t, 300_000)
	sh = e.move(t, sh.Id, false, 45_000, "Beli es batu + gas")
	require.Equal(t, int64(255_000), sh.ExpectedCash)
	require.Equal(t, int64(45_000), sh.CashOut)
	sh = e.move(t, sh.Id, true, 100_000, "Tambah uang kembalian")
	require.Equal(t, int64(355_000), sh.ExpectedCash)
	require.Len(t, sh.Moves, 2)
	require.Equal(t, "Beli es batu + gas", sh.Moves[0].Note)
	require.NotEmpty(t, sh.Moves[0].UserName)

	e.applyEvents(t)
	e.applyEvents(t) // delivered twice: posted once
	out := e.entries(t, kas, "EXPENSE")
	require.Len(t, out, 1)
	require.Equal(t, int64(-45_000), out[0].Amount)
	require.Equal(t, "00000000-0000-4000-8000-00000000fc07", *out[0].CategoryID)
	require.Equal(t, sh.Id, *out[0].ShiftID)
	in := e.entries(t, kas, "INCOME")
	require.Len(t, in, 1)
	require.Equal(t, int64(100_000), in[0].Amount)
	require.Equal(t, "00000000-0000-4000-8000-00000000fc12", *in[0].CategoryID)

	_, err := e.svc.RecordCashMove(e.ctx, connect.NewRequest(&posifacev1.RecordCashMoveRequest{
		ShiftId: sh.Id, Direction: posifacev1.CashMoveDirection_CASH_MOVE_DIRECTION_OUT, Amount: 1000}))
	requireToken(t, err, connect.CodeInvalidArgument, "shift.note_required")
	_, err = e.svc.RecordCashMove(e.ctx, connect.NewRequest(&posifacev1.RecordCashMoveRequest{
		ShiftId: sh.Id, Direction: posifacev1.CashMoveDirection_CASH_MOVE_DIRECTION_OUT, Amount: 0, Note: "x"}))
	requireToken(t, err, connect.CodeInvalidArgument, "shift.amount_invalid")

	_, err = e.svc.CloseShift(e.ctx, connect.NewRequest(&posifacev1.CloseShiftRequest{ShiftId: sh.Id, Coins: 355_000}))
	require.NoError(t, err)
	_, err = e.svc.RecordCashMove(e.ctx, connect.NewRequest(&posifacev1.RecordCashMoveRequest{
		ShiftId: sh.Id, Direction: posifacev1.CashMoveDirection_CASH_MOVE_DIRECTION_IN, Amount: 1000, Note: "x"}))
	requireToken(t, err, connect.CodeFailedPrecondition, "shift.not_open")
}

// With no cash account set up for the warehouse, a move is recorded on the
// shift and posts nothing.
// acceptance: SHIFT-3
func TestRecordCashMove_NoCashAccountPostsNothing(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	sh := e.open(t, 0)
	e.move(t, sh.Id, false, 5_000, "Parkir")
	e.applyEvents(t)
	var n int64
	require.NoError(t, e.db.Table("financial_account_entries").Where("shift_id = ?", sh.Id).Count(&n).Error)
	require.Zero(t, n)
}
