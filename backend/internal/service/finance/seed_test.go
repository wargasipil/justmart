package finance_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/justmart/backend/internal/model"
)

// seedCompletedSale inserts a COMPLETED sale row directly (the sale flow
// itself is the sale package's business; here only the id and number matter).
func seedCompletedSale(t *testing.T, db *gorm.DB, cashierID, warehouseID string, total int64) string {
	t.Helper()
	no := "INV-TEST-1"
	now := time.Now()
	s := model.Sale{SaleNo: &no, CashierUserID: cashierID, Total: total, PaidAmount: total,
		Status: "COMPLETED", WarehouseID: &warehouseID, CompletedAt: &now}
	require.NoError(t, db.Create(&s).Error)
	return s.ID
}

// seedSupplierPayment inserts a supplier, a purchase order and one payment row.
func seedSupplierPayment(t *testing.T, db *gorm.DB, userID, accountID string, amount int64) string {
	t.Helper()
	var po model.PurchaseOrder
	if err := db.Where("po_no = ?", "PO-TEST-1").First(&po).Error; err != nil {
		var wh model.Warehouse
		require.NoError(t, db.Where("is_default").First(&wh).Error)
		sup := model.Supplier{Code: "SUP-F", Name: "Supplier F"}
		require.NoError(t, db.Create(&sup).Error)
		no := "PO-TEST-1"
		po = model.PurchaseOrder{PoNo: &no, SupplierID: sup.ID, WarehouseID: wh.ID, Status: "SENT", CreatedBy: userID}
		require.NoError(t, db.Create(&po).Error)
	}
	p := model.SupplierPayment{PurchaseOrderID: po.ID, Amount: amount, AccountID: &accountID,
		PaidAt: time.Now(), UserID: userID}
	require.NoError(t, db.Create(&p).Error)
	return p.ID
}
