package stock

import (
	"fmt"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/metric"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// CatchUpResult is what CatchUp found written by a build without the event bus.
type CatchUpResult struct {
	Movements      int  // ledger rows written after the mark
	VoidedReceipts int  // receipts cancelled after the mark (their movements were deleted)
	LedgerRebuilt  bool // stock_daily_reports recomputed from the whole ledger
	Orders         int  // purchase orders announced now (purchase_order_changed)
}

// Any reports whether CatchUp found anything.
func (r CatchUpResult) Any() bool { return r.Movements+r.VoidedReceipts+r.Orders > 0 }

// CatchUp brings the stock report up to date, in tx, with what an older build (no event bus: v1.7.0 after a revert)
// did to this database after `after` (internal/catchup).
//
//   - The ledger: when a row was written after `after`, or a receipt was cancelled after it (a cancel DELETES its
//     movements, which leaves nothing to find by date), stock_daily_reports is recomputed from the whole ledger, the
//     same SQL RebuildReports runs. Exact, history included, and never counts twice: a cell is a sum, not an addition.
//   - What is on its way: every purchase order changed after `after` (edited, sent, received, a receipt cancelled) is
//     announced (purchase_order_changed); the bus books the difference from what was booked before on today, as for
//     any change folded late. An order whose figures did not change books nothing.
func CatchUp(tx *gorm.DB, after time.Time) (CatchUpResult, error) {
	var res CatchUpResult
	cut := common.FracEpoch(after)

	var n int64
	if err := tx.Model(&model.StockMovement{}).Where(common.FracEpochExpr(tx, "created_at")+" > ?", cut).
		Count(&n).Error; err != nil {
		return res, fmt.Errorf("stock catch-up: movements: %w", err)
	}
	res.Movements = int(n)
	if err := tx.Table("purchase_receipts").
		Where("voided_at IS NOT NULL AND "+common.FracEpochExpr(tx, "voided_at")+" > ?", cut).
		Count(&n).Error; err != nil {
		return res, fmt.Errorf("stock catch-up: cancelled receipts: %w", err)
	}
	res.VoidedReceipts = int(n)
	if res.Movements > 0 || res.VoidedReceipts > 0 {
		if err := rebuildLedger(tx); err != nil {
			return res, err
		}
		res.LedgerRebuilt = true
	}

	var orders []string
	if err := tx.Raw(`SELECT id FROM purchase_orders WHERE `+common.FracEpochExpr(tx, "updated_at")+` > ?
	UNION SELECT purchase_order_id FROM purchase_receipts WHERE `+common.FracEpochExpr(tx, "created_at")+` > ?
	   OR (voided_at IS NOT NULL AND `+common.FracEpochExpr(tx, "voided_at")+` > ?)
	ORDER BY 1`, cut, cut, cut).Scan(&orders).Error; err != nil {
		return res, fmt.Errorf("stock catch-up: purchase orders: %w", err)
	}
	for _, id := range orders {
		if id == "" {
			continue
		}
		if _, err := events.Enqueue(tx, events.TopicPurchaseOrderChanged, events.PurchaseOrderChanged{PurchaseOrderID: id}); err != nil {
			return res, fmt.Errorf("stock catch-up: announce order %s: %w", id, err)
		}
		res.Orders++
	}
	return res, nil
}

// rebuildLedger recomputes stock_daily_reports from the whole ledger in tx (RebuildReports' first half).
func rebuildLedger(tx *gorm.DB) error {
	if err := tx.Exec("DELETE FROM stock_daily_reports").Error; err != nil {
		return err
	}
	day := common.LocalDayKeyExpr(tx, "sm.created_at")
	err := tx.Exec(`INSERT INTO stock_daily_reports (day, warehouse_id, batch_id, product_id, qty)
	SELECT ` + metric.DayValue(tx, "c.day") + `, c.warehouse_id, c.batch_id, c.product_id, SUM(c.qty)
	  FROM (SELECT ` + day + ` AS day, sm.warehouse_id AS warehouse_id, sm.batch_id AS batch_id,
	               b.product_id AS product_id, sm.qty AS qty
	          FROM stock_movements sm JOIN batches b ON b.id = sm.batch_id) c
	 GROUP BY c.day, c.warehouse_id, c.batch_id, c.product_id
	HAVING SUM(c.qty) <> 0`).Error
	if err != nil {
		return fmt.Errorf("rebuild stock_daily_reports: %w", err)
	}
	return nil
}
