package sale_test

import (
	"testing"

	"github.com/stretchr/testify/require"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/servicetest"
)

// acceptance: RET-6
// Goods set aside on a Disiapkan supplier return are not sellable: FEFO skips
// them, and a sale that needs them is refused as short stock.
func TestCompleteSale_HeldForASupplierReturnIsNotSold(t *testing.T) {
	t.Parallel()
	svc, ctx, db, ownerID := newSaleSvc(t)
	prodID := seedProduct(t, db, "HELD-1", "Paracetamol", 1000)
	first := seedLot(t, db, prodID, ownerID, "FIRST", dateIn(10), 5) // FEFO would take it first
	second := seedLot(t, db, prodID, ownerID, "SECOND", dateIn(60), 5)
	servicetest.HoldForReturn(t, db, ownerID, defaultWarehouseID(t, db), first, 4)

	saleID := draftWith(t, svc, ctx, prodID, 3)
	res, err := checkout(svc, ctx, saleID)
	require.NoError(t, err)
	require.Equal(t, posifacev1.SaleStatus_SALE_STATUS_COMPLETED, res.Msg.Sale.Status)
	// 1 free on the first lot, the rest from the second.
	require.Equal(t, map[string]int32{first: -1, second: -2}, saleMovements(t, db, saleID))

	// 3 left free (second lot); 4 held. Asking for 4 is short.
	saleID = draftWith(t, svc, ctx, prodID, 4)
	_, err = checkout(svc, ctx, saleID)
	requireRefused(t, svc, ctx, db, saleID, err, "sale.insufficient_stock")
	require.Equal(t, int64(4), onHand(t, db, first)) // the held goods stay
	var n int64
	require.NoError(t, db.Model(&model.StockMovement{}).Where("batch_id = ? AND type = ?", first, "SALE").Count(&n).Error)
	require.Equal(t, int64(1), n)
}
