package shift_test

import (
	"context"
	"testing"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
)

// The shift report adds up what the shift took per way of paying (cash,
// non-cash, credit), what it sold and its discounts; sales without the shift
// are not in it.
// acceptance: SHIFT-5
func TestGetShift_Report(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	sh := e.open(t, 300_000)
	e.sell(t, sh.Id, 10_000, 3, cash())
	e.sell(t, sh.Id, 25_000, 1, nonCash())
	e.sell(t, "", 99_000, 1, cash()) // no shift: not in the report

	r := e.get(t, sh.Id)
	require.EqualValues(t, 2, r.SaleCount)
	require.Equal(t, int64(30_000), taking(r, "CASH"))
	require.Equal(t, int64(25_000), taking(r, "NON_CASH"))
	require.Equal(t, int64(30_000), r.CashSales)
	require.EqualValues(t, 4, r.ItemsSold)
	require.Equal(t, int64(330_000), r.ExpectedCash)
	require.NotEmpty(t, r.OpenedByName)
	require.NotEmpty(t, r.WarehouseName)

	_, err := e.svc.GetShift(e.ctx, connect.NewRequest(&posifacev1.GetShiftRequest{Id: "00000000-0000-4000-8000-000000000999"}))
	requireToken(t, err, connect.CodeNotFound, "shift.not_found")
}

// A cashier reads only the shifts of their active warehouse.
// acceptance: SHIFT-5
func TestGetShift_CashierOtherWarehouseNotFound(t *testing.T) {
	t.Parallel()
	e := newEnv(t)
	sh := e.open(t, 0)
	other := model.Warehouse{Code: "GD2", Name: "Gudang 2", Active: true}
	require.NoError(t, e.db.Create(&other).Error)
	cashier := model.User{Email: "kasir@shift.test", Name: "Kasir", PasswordHash: "x", Role: "CASHIER", Active: true}
	require.NoError(t, e.db.Create(&cashier).Error)
	ctx := servicetest.CtxInWarehouse(context.Background(), "CASHIER", cashier.ID, other.ID)
	_, err := e.svc.GetShift(ctx, connect.NewRequest(&posifacev1.GetShiftRequest{Id: sh.Id}))
	requireToken(t, err, connect.CodeNotFound, "shift.not_found")
}
