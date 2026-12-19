package sale_test

import (
	"testing"
	"time"

	"connectrpc.com/connect"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
)

// seedShift inserts a shift on a fresh drawer of warehouseID.
func seedShift(t *testing.T, db *gorm.DB, warehouseID, userID, status string) string {
	t.Helper()
	d := model.CashDrawer{WarehouseID: warehouseID, Name: "Laci " + status + warehouseID[len(warehouseID)-3:], Active: true}
	require.NoError(t, db.Create(&d).Error)
	sh := model.CashShift{WarehouseID: warehouseID, DrawerID: d.ID, Status: status, OpenedBy: userID, OpenedAt: time.Now()}
	require.NoError(t, db.Create(&sh).Error)
	return sh.ID
}

// CompleteSale stamps the till's open shift on the sale, and refuses a shift
// that is closed or belongs to another warehouse (card R4).
// acceptance: SHIFT-8
func TestCompleteSale_Shift(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	productID := seedProduct(t, db, "shift-1", "Kopi", 5000)
	seedStock(t, db, productID, ownerID, 50)
	closed := seedShift(t, db, mainWarehouseID, ownerID, "CLOSED")
	other := model.Warehouse{Code: "GD-SH", Name: "Gudang lain", Active: true}
	require.NoError(t, db.Create(&other).Error)
	elsewhere := seedShift(t, db, other.ID, ownerID, "OPEN")
	open := seedShift(t, db, mainWarehouseID, ownerID, "OPEN")

	saleID := startDraft(t, svc, ctx)
	_, err := svc.AddItem(ctx, connect.NewRequest(&posifacev1.AddItemRequest{SaleId: saleID, ProductId: productID, Qty: 1}))
	require.NoError(t, err)
	complete := func(shiftID string) (*connect.Response[posifacev1.CompleteSaleResponse], error) {
		return svc.CompleteSale(ctx, connect.NewRequest(&posifacev1.CompleteSaleRequest{
			SaleId: saleID, PaymentSource: posifacev1.PaymentSource_PAYMENT_SOURCE_CASH, PaidAmount: 5000, ShiftId: shiftID}))
	}
	_, err = complete(closed)
	requireShiftToken(t, err, connect.CodeFailedPrecondition, "shift.not_open")
	_, err = complete(elsewhere)
	requireShiftToken(t, err, connect.CodeFailedPrecondition, "shift.wrong_warehouse")
	res, err := complete(open)
	require.NoError(t, err)
	require.Equal(t, open, res.Msg.Sale.ShiftId)

	// The refund records the drawer that paid it back.
	ref, err := svc.RefundSale(ctx, connect.NewRequest(&posifacev1.RefundSaleRequest{SaleId: saleID, ShiftId: open}))
	require.NoError(t, err)
	require.Equal(t, open, ref.Msg.Sale.RefundShiftId)
}

func requireShiftToken(t *testing.T, err error, code connect.Code, token string) {
	t.Helper()
	require.Error(t, err)
	require.Equal(t, code, connect.CodeOf(err))
	var ce *connect.Error
	require.ErrorAs(t, err, &ce)
	require.Equal(t, token, ce.Message())
}
