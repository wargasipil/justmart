package shift_test

import (
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
)

// With "Wajib buka kasir" on, a sale with no shift is refused
// (shift.required) and one on the open shift completes; off again, a sale
// needs no shift.
// acceptance: SHIFT-7
func TestSetShiftSettings_RequireShiftGatesTheSale(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	res, err := e.svc.SetShiftSettings(e.ctx, connect.NewRequest(&posifacev1.SetShiftSettingsRequest{RequireShift: true}))
	require.NoError(t, err)
	require.True(t, res.Msg.RequireShift)
	got, err := e.svc.GetShiftSettings(e.ctx, connect.NewRequest(&posifacev1.GetShiftSettingsRequest{}))
	require.NoError(t, err)
	require.True(t, got.Msg.RequireShift)

	pid := e.product(t, 5_000)
	start, err := e.sales.StartSale(e.ctx, connect.NewRequest(&posifacev1.StartSaleRequest{}))
	require.NoError(t, err)
	_, err = e.sales.AddItem(e.ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: start.Msg.Sale.Id, ProductId: pid, Qty: 1}))
	require.NoError(t, err)
	_, err = e.sales.CompleteSale(e.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: start.Msg.Sale.Id, PaymentSource: cash(), PaidAmount: 5_000}))
	requireToken(t, err, connect.CodeFailedPrecondition, "shift.required")

	sh := e.open(t, 0)
	done, err := e.sales.CompleteSale(e.ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
		SaleId: start.Msg.Sale.Id, PaymentSource: cash(), PaidAmount: 5_000, ShiftId: sh.Id}))
	require.NoError(t, err)
	require.Equal(t, sh.Id, done.Msg.Sale.ShiftId)

	_, err = e.svc.SetShiftSettings(e.ctx, connect.NewRequest(&posifacev1.SetShiftSettingsRequest{RequireShift: false}))
	require.NoError(t, err)
	free := e.sell(t, "", 1_000, 1, cash())
	require.Empty(t, free.ShiftId)
}
