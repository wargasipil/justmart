package servicetest

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
)

// HoldForReturn sets qty base units of a lot aside on a Disiapkan supplier
// return (card RT1) in warehouseID, the way CreateSupplierReturn leaves it,
// so a package that consumes stock can prove it leaves held goods alone.
// Returns the return's id.
func HoldForReturn(t *testing.T, db *gorm.DB, userID, warehouseID, batchID string, qty int32) string {
	t.Helper()
	var lot model.Batch
	require.NoError(t, db.Where("id = ?", batchID).First(&lot).Error)
	no := "RTN-TEST-" + batchID[:8]
	r := model.PurchaseReturn{ReturnNo: &no, WarehouseID: warehouseID, ReturnedAt: time.Now(),
		ReturnedBy: userID, Status: "PREPARED", SupplierID: lot.SupplierID}
	require.NoError(t, db.Create(&r).Error)
	require.NoError(t, db.Create(&model.PurchaseReturnItem{PurchaseReturnID: r.ID, ProductID: lot.ProductID,
		BatchID: lot.ID, Qty: qty, UnitCostPrice: lot.CostPrice, UnitFactor: 1, Reason: "RUSAK",
		Value: int64(qty) * lot.CostPrice}).Error)
	return r.ID
}
