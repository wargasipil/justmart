package upgrade_test

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/justmart/backend/internal/dbmigrate"
	"github.com/justmart/backend/internal/model"
)

// acceptance: RET-1
// The returns a v1.7.0 shop made carry over to the one supplier-return model
// (00085) unchanged in meaning: Selesai, settled as Potong tagihan on their
// own order for what that order was credited, every line closed with no loss,
// and the supplier taken from the order. Nothing about them is open, held or
// owed, so no stock or money figure moves.
func TestUpgrade_OldPurchaseReturnsCarryOver(t *testing.T) {
	for _, typ := range []string{"pharmacy", "retail"} {
		t.Run(typ, func(t *testing.T) {
			s := newShop(t, typ)
			g := s.open(t)
			// The fixtures hold no return, so make two the way v1.7.0's
			// CreatePurchaseReturn wrote them: one per order, on its
			// received lines; the second credited a pack price (7 rupiah
			// over qty x unit cost).
			var lines []struct {
				ID, PurchaseOrderItemID, ProductID, BatchID, PurchaseOrderID, WarehouseID string
				UnitCostPrice                                                             int64
			}
			require.NoError(t, g.Raw(`SELECT pri.id, pri.purchase_order_item_id, pri.product_id, pri.batch_id,
				pr.purchase_order_id, po.warehouse_id, pri.unit_cost_price
				FROM purchase_receipt_items pri JOIN purchase_receipts pr ON pr.id = pri.purchase_receipt_id
				JOIN purchase_orders po ON po.id = pr.purchase_order_id
				WHERE pri.batch_id IS NOT NULL ORDER BY pri.id LIMIT 2`).Scan(&lines).Error)
			require.Len(t, lines, 2)
			var user string
			require.NoError(t, g.Raw(`SELECT id FROM users ORDER BY id LIMIT 1`).Scan(&user).Error)
			for i, l := range lines {
				retID := []string{"7a000000-0000-4000-8000-000000000001", "7a000000-0000-4000-8000-000000000002"}[i]
				itemIDs := []string{"7b000000-0000-4000-8000-000000000001", "7b000000-0000-4000-8000-000000000002"}
				refund := 2*l.UnitCostPrice + int64(i)*7
				require.NoError(t, g.Exec(`INSERT INTO purchase_returns (id, return_no, purchase_order_id, warehouse_id, returned_at,
					returned_by, reason, note, refund_amount, created_at) VALUES (?, ?, ?, ?, ?, ?, 'rusak', '', ?, ?)`,
					retID, "RTN-OLD-"+retID[len(retID)-1:], l.PurchaseOrderID, l.WarehouseID, "2026-01-05", user, refund, time.Now()).Error)
				require.NoError(t, g.Exec(`INSERT INTO purchase_return_items (id, purchase_return_id, purchase_receipt_item_id,
					purchase_order_item_id, product_id, batch_id, qty, unit_cost_price, unit_name, unit_factor)
					VALUES (?, ?, ?, ?, ?, ?, 2, ?, '', 1)`, itemIDs[i], retID, l.ID, l.PurchaseOrderItemID, l.ProductID, l.BatchID,
					l.UnitCostPrice).Error)
			}
			type old struct {
				ID, PurchaseOrderID, SupplierID string
				RefundAmount                    int64
			}
			var before []old
			require.NoError(t, g.Raw(`SELECT r.id, r.purchase_order_id, po.supplier_id, r.refund_amount
				FROM purchase_returns r JOIN purchase_orders po ON po.id = r.purchase_order_id ORDER BY r.id`).Scan(&before).Error)
			require.NotEmpty(t, before, "the v1.7.0 fixture has purchase returns")

			sqlDB, err := g.DB()
			require.NoError(t, err)
			require.NoError(t, dbmigrate.Run(sqlDB, s.driver))

			for _, o := range before {
				var r model.PurchaseReturn
				require.NoError(t, g.Preload("Items").Where("id = ?", o.ID).First(&r).Error)
				require.Equal(t, "DONE", r.Status)
				require.True(t, r.IsLegacy)
				require.Equal(t, o.SupplierID, *r.SupplierID)
				require.NotNil(t, r.SentAt)
				require.NotNil(t, r.DoneAt)

				var set model.PurchaseReturnSettlement
				require.NoError(t, g.Where("purchase_return_id = ?", o.ID).First(&set).Error)
				require.Equal(t, "BILL", set.MoneyForm)
				require.Equal(t, o.PurchaseOrderID, *set.PurchaseOrderID)
				require.Equal(t, o.RefundAmount, set.MoneyAmount)

				var sum int64
				for _, it := range r.Items {
					require.NotNil(t, it.SettlementID)
					require.Equal(t, set.ID, *it.SettlementID)
					require.Equal(t, "MONEY", it.SettleKind)
					require.Equal(t, it.Value, it.SettledAmount)
					require.Zero(t, it.LossAmount)
					sum += it.Value
				}
				require.Equal(t, o.RefundAmount, sum, "line values add up to what the order was credited")
			}
			// Nothing is held or tagged.
			var n int64
			require.NoError(t, g.Model(&model.PurchaseReturn{}).Where("status <> ?", "DONE").Count(&n).Error)
			require.Zero(t, n)
			require.NoError(t, g.Model(&model.StockMovement{}).Where("purchase_return_item_id IS NOT NULL").Count(&n).Error)
			require.Zero(t, n)
		})
	}
}
