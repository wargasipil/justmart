package shift_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// Typed errors (docs/errors.md, card E2): Buka / Tutup kasir refusals say
// which drawer, who has it open and since when, and the allowed amounts.
// Engine-agnostic: passes on SQLite and Postgres.

func shiftErrOf(t *testing.T, err error, token string) *posifacev1.ShiftServiceErr {
	t.Helper()
	require.Error(t, err)
	require.Equal(t, token, errs.Token(err), err.Error())
	se, ok := errs.Detail[*posifacev1.ShiftServiceErr](err)
	require.True(t, ok, "want a ShiftServiceErr detail, got %v", err)
	return se
}

// acceptance: ERR-18
func TestTypedErrors_ShiftRefusalsCarryData(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	var owner model.User
	require.NoError(t, e.db.First(&owner, "id = ?", e.ownerID).Error)
	d := e.drawer(t)

	// A negative opening cash names the field and the allowed range.
	_, err := e.svc.OpenShift(e.ctx, connect.NewRequest(&posifacev1.OpenShiftRequest{DrawerId: d.Id, OpeningCash: -1}))
	ai := shiftErrOf(t, err, "shift.amount_invalid").GetAmountInvalid()
	require.Equal(t, "opening_cash", ai.GetField())
	require.Equal(t, int64(0), ai.GetMinAmount())
	require.Positive(t, ai.GetMaxAmount())

	// The drawer is open: a second open names who has it.
	sh := e.open(t, 100_000)
	_, err = e.svc.OpenShift(e.ctx, connect.NewRequest(&posifacev1.OpenShiftRequest{DrawerId: d.Id}))
	require.Equal(t, connect.CodeAlreadyExists, connect.CodeOf(err))
	db := shiftErrOf(t, err, "shift.drawer_busy").GetDrawerBusy()
	require.Equal(t, d.Id, db.GetDrawerId())
	require.Equal(t, d.Name, db.GetDrawerName())
	require.Equal(t, owner.Name, db.GetCashierName())
	require.NotZero(t, db.GetOpenedUnix())

	// A count with the same note twice is refused, naming that note.
	_, err = e.svc.CloseShift(e.ctx, connect.NewRequest(&posifacev1.CloseShiftRequest{ShiftId: sh.Id, Count: []*posifacev1.CashCountLine{
		{Denomination: 50_000, Count: 1}, {Denomination: 50_000, Count: 1},
	}}))
	ci := shiftErrOf(t, err, "shift.count_invalid").GetCountInvalid()
	require.Equal(t, int64(50_000), ci.GetDenominationAmount())

	// Kas masuk / keluar needs a note.
	_, err = e.svc.RecordCashMove(e.ctx, connect.NewRequest(&posifacev1.RecordCashMoveRequest{ShiftId: sh.Id, Direction: posifacev1.CashMoveDirection_CASH_MOVE_DIRECTION_IN, Amount: 5_000}))
	require.Equal(t, "shift.note_required", errs.Token(err))
	require.Equal(t, "note", errs.CommonOf(err).GetInvalidField().GetField())

	// Closed: a later cash move names the drawer and when it closed.
	_, err = e.svc.CloseShift(e.ctx, connect.NewRequest(&posifacev1.CloseShiftRequest{ShiftId: sh.Id, Coins: 100_000}))
	require.NoError(t, err)
	_, err = e.svc.RecordCashMove(e.ctx, connect.NewRequest(&posifacev1.RecordCashMoveRequest{ShiftId: sh.Id, Direction: posifacev1.CashMoveDirection_CASH_MOVE_DIRECTION_IN, Amount: 5_000, Note: "x"}))
	no := shiftErrOf(t, err, "shift.not_open").GetShiftNotOpen()
	require.Equal(t, sh.Id, no.GetShiftId())
	require.Equal(t, d.Name, no.GetDrawerName())
	require.NotZero(t, no.GetClosedUnix())

	// A sale naming the closed shift is refused the same way.
	pid := e.product(t, 1000)
	sale, err := e.sales.StartSale(e.ctx, connect.NewRequest(&posifacev1.StartSaleRequest{}))
	require.NoError(t, err)
	_, err = e.sales.AddItem(e.ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: sale.Msg.Sale.Id, ProductId: pid, Qty: 1}))
	require.NoError(t, err)
	_, err = e.sales.CompleteSale(e.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: sale.Msg.Sale.Id, PaymentSource: cash(), PaidAmount: 1000, ShiftId: sh.Id}))
	require.Equal(t, d.Name, shiftErrOf(t, err, "shift.not_open").GetShiftNotOpen().GetDrawerName())

	// "Wajib buka kasir": no shift at all.
	require.NoError(t, common.SetRequireShift(context.Background(), e.db, true))
	_, err = e.sales.CompleteSale(e.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{SaleId: sale.Msg.Sale.Id, PaymentSource: cash(), PaidAmount: 1000}))
	require.NotNil(t, shiftErrOf(t, err, "shift.required").GetShiftRequired())

	// Drawer names: taken (the shared form, with the name) and too long.
	_, err = e.svc.CreateDrawer(e.ctx, connect.NewRequest(&posifacev1.CreateDrawerRequest{Name: d.Name}))
	tk := errs.CommonOf(err).GetTaken()
	require.Equal(t, "shift.drawer_name_taken", errs.Token(err))
	require.Equal(t, "drawer", tk.GetEntity())
	require.Equal(t, d.Name, tk.GetValue())
	_, err = e.svc.CreateDrawer(e.ctx, connect.NewRequest(&posifacev1.CreateDrawerRequest{Name: "Laci yang namanya jauh terlalu panjang untuk muat"}))
	inv := errs.CommonOf(err).GetInvalidField()
	require.Equal(t, "max_len", inv.GetRule())
	require.Equal(t, int64(40), inv.GetMax())

	missing := "00000000-0000-0000-0000-00000000dead"
	_, err = e.svc.GetShift(e.ctx, connect.NewRequest(&posifacev1.GetShiftRequest{Id: missing}))
	require.Equal(t, connect.CodeNotFound, connect.CodeOf(err))
	require.Equal(t, "shift", errs.CommonOf(err).GetNotFound().GetEntity())
}
