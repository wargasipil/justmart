package stock

import (
	"context"
	"fmt"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/metric"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// THE STOCK REPORT TABLES (CLAUDE.md "Analytics revamp", migration 00068), read by Ready stock:
//
//   - stock_daily_reports: the stock ledger (stock_movements) summed per cell, a cell being one LOCAL day of one
//     warehouse and lot. Units on hand at the close of day D = Σ qty over the days <= D. A stock_moved event (every
//     ledger write announces itself: model.StockMovement's AfterCreate hook, CancelReceipt for its one delete)
//     RECOMPUTES its cell from the ledger, so a redelivered or reordered event lands the same figures. A lot's cost and
//     expiry are read from batches when the report is read: a corrected cost or expiry reaches every day at once.
//   - stock_ongoing_daily_reports: units still to arrive on open purchase orders, as changes per local day. The orders
//     keep no history of what was on its way when, so a purchase_order_changed event books, on the day the change was
//     made, the difference between what the order has on its way now and what stock_ongoing_booked says was booked for
//     it before; a repeat books nothing. A change folded late is booked on the day of the event that folds it.
//
// RebuildReports recomputes both from the operational tables at boot when they were never built, or were built by an
// older stockReportVersion. The ledger is rebuilt exactly; an order's on-the-way history before the build is not
// kept anywhere, so the rebuild books what each open order has on its way now on the day the order was created.

const (
	// ReportSubscriber is the stock report's name on the event bus.
	ReportSubscriber = "stock_report"

	stockReportName = "stock"
	// stockReportVersion: bump when the cell sums change, so every install rebuilds its history at the next boot.
	stockReportVersion = 1

	// expiringWindowDays: a lot counts as expiring on day P when P <= expiry < P + 30 (the old product page's rule).
	expiringWindowDays = 30
)

// openPOStatuses are the orders whose lines still have units on their way (the old product page's "ongoing").
var openPOStatuses = []string{common.POStatusDraft, common.POStatusSent, common.POStatusPartiallyReceived}

// RegisterEventHandlers subscribes the stock report to the ledger and purchase order events.
func (a *StockAnalytic) RegisterEventHandlers(reg *events.Registry) {
	reg.Handle(ReportSubscriber, events.TopicStockMoved, a.onStockMoved)
	reg.Handle(ReportSubscriber, events.TopicPurchaseOrderChanged, a.onPurchaseOrderChanged)
}

// EnsureReports rebuilds the stock report tables at boot when they were never built or were built by older logic.
func EnsureReports(ctx context.Context, db *gorm.DB) (bool, error) {
	return metric.EnsureBuilt(ctx, db, stockReportName, stockReportVersion, RebuildReports)
}

// stockReportAsOf is the stock report's "as of": every ledger and order change made before it has been folded.
func stockReportAsOf(db *gorm.DB) (int64, error) {
	t, err := events.FoldedUpTo(db, ReportSubscriber, events.TopicStockMoved, events.TopicPurchaseOrderChanged)
	if err != nil {
		return 0, err
	}
	return t.Unix(), nil
}

func (a *StockAnalytic) onStockMoved(_ context.Context, tx *gorm.DB, ev events.Event) error {
	var p events.StockMoved
	if err := ev.Decode(&p); err != nil {
		return err
	}
	if err := foldLedgerCell(tx, p.WarehouseID, p.BatchID, time.Unix(p.OccurredAt, 0)); err != nil {
		return fmt.Errorf("stock report: %w", err)
	}
	return nil
}

// foldLedgerCell recomputes one stock_daily_reports cell (warehouse × lot × the local day holding at) from the ledger.
func foldLedgerCell(tx *gorm.DB, warehouseID, batchID string, at time.Time) error {
	day, start, end := metric.LocalDay(at)
	var qty int64
	if err := tx.Model(&model.StockMovement{}).
		Where("warehouse_id = ? AND batch_id = ? AND created_at >= ? AND created_at < ?", warehouseID, batchID, start, end).
		Select("COALESCE(SUM(qty), 0)").Scan(&qty).Error; err != nil {
		return err
	}
	dayArg := metric.DayArg(tx)
	if err := tx.Exec(`DELETE FROM stock_daily_reports WHERE warehouse_id = ? AND day = `+dayArg+` AND batch_id = ?`,
		warehouseID, day, batchID).Error; err != nil {
		return err
	}
	if qty == 0 {
		return nil
	}
	var productID string
	if err := tx.Model(&model.Batch{}).Where("id = ?", batchID).Select("product_id").Scan(&productID).Error; err != nil {
		return err
	}
	return tx.Exec(`INSERT INTO stock_daily_reports (day, warehouse_id, batch_id, product_id, qty)
	VALUES (`+dayArg+`, ?, ?, ?, ?)`, day, warehouseID, batchID, productID, qty).Error
}

func (a *StockAnalytic) onPurchaseOrderChanged(_ context.Context, tx *gorm.DB, ev events.Event) error {
	var p events.PurchaseOrderChanged
	if err := ev.Decode(&p); err != nil {
		return err
	}
	if err := foldPurchaseOrder(tx, p.PurchaseOrderID, ev.OccurredAt); err != nil {
		return fmt.Errorf("stock ongoing report: %w", err)
	}
	return nil
}

// onTheWay is what one order line group (an order × product) has on its way.
type onTheWay struct {
	ProductID   string
	WarehouseID string
	Qty         int64
}

// onTheWaySQL lists, per order and product, the units an open order still has on its way: Σ ordered − received.
const onTheWaySQL = `SELECT po.id AS purchase_order_id, CAST(poi.product_id AS TEXT) AS product_id,
       CAST(po.warehouse_id AS TEXT) AS warehouse_id, SUM(poi.ordered_qty - poi.received_qty) AS qty
  FROM purchase_order_items poi
  JOIN purchase_orders po ON po.id = poi.purchase_order_id
 WHERE po.status IN @open`

// foldPurchaseOrder books, on the local day of at, the difference between what order poID has on its way now and
// what was booked for it before, per product.
func foldPurchaseOrder(tx *gorm.DB, poID string, at time.Time) error {
	var now []onTheWay
	if err := tx.Raw(onTheWaySQL+` AND po.id = @po GROUP BY po.id, poi.product_id, po.warehouse_id`,
		map[string]any{"open": openPOStatuses, "po": poID}).Scan(&now).Error; err != nil {
		return err
	}
	var before []onTheWay
	if err := tx.Raw(`SELECT CAST(product_id AS TEXT) AS product_id, CAST(warehouse_id AS TEXT) AS warehouse_id, qty
	  FROM stock_ongoing_booked WHERE purchase_order_id = ?`, poID).Scan(&before).Error; err != nil {
		return err
	}

	type cell struct{ warehouseID, productID string }
	delta := map[cell]int64{}
	for _, b := range before {
		delta[cell{b.WarehouseID, b.ProductID}] -= b.Qty
	}
	for _, n := range now {
		delta[cell{n.WarehouseID, n.ProductID}] += n.Qty
	}

	day, _, _ := metric.LocalDay(at)
	dayArg := metric.DayArg(tx)
	for c, d := range delta {
		if d == 0 {
			continue
		}
		if err := addOngoing(tx, dayArg, day, c.warehouseID, c.productID, d); err != nil {
			return err
		}
	}

	if err := tx.Exec(`DELETE FROM stock_ongoing_booked WHERE purchase_order_id = ?`, poID).Error; err != nil {
		return err
	}
	for _, n := range now {
		if n.Qty == 0 {
			continue
		}
		if err := tx.Exec(`INSERT INTO stock_ongoing_booked (purchase_order_id, product_id, warehouse_id, qty)
		VALUES (?, ?, ?, ?)`, poID, n.ProductID, n.WarehouseID, n.Qty).Error; err != nil {
			return err
		}
	}
	return nil
}

// addOngoing adds d to one stock_ongoing_daily_reports cell, dropping the row when it comes to 0.
func addOngoing(tx *gorm.DB, dayArg, day, warehouseID, productID string, d int64) error {
	var cur []int64
	if err := tx.Raw(`SELECT qty FROM stock_ongoing_daily_reports
	  WHERE warehouse_id = ? AND day = `+dayArg+` AND product_id = ?`, warehouseID, day, productID).
		Scan(&cur).Error; err != nil {
		return err
	}
	if err := tx.Exec(`DELETE FROM stock_ongoing_daily_reports
	  WHERE warehouse_id = ? AND day = `+dayArg+` AND product_id = ?`, warehouseID, day, productID).Error; err != nil {
		return err
	}
	total := d
	if len(cur) > 0 {
		total += cur[0]
	}
	if total == 0 {
		return nil
	}
	return tx.Exec(`INSERT INTO stock_ongoing_daily_reports (day, warehouse_id, product_id, qty)
	VALUES (`+dayArg+`, ?, ?, ?)`, day, warehouseID, productID, total).Error
}

// RebuildReports recomputes the stock report tables from the operational tables, every day of history, in tx (the
// caller's transaction). The ledger is the same sum the fold computes per cell; open orders book what they have on
// their way now on the day they were created.
func RebuildReports(tx *gorm.DB) error {
	for _, table := range []string{"stock_daily_reports", "stock_ongoing_daily_reports", "stock_ongoing_booked"} {
		if err := tx.Exec("DELETE FROM " + table).Error; err != nil {
			return err
		}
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

	var open []struct {
		PurchaseOrderID string
		ProductID       string
		WarehouseID     string
		Qty             int64
	}
	if err := tx.Raw(onTheWaySQL+` GROUP BY po.id, poi.product_id, po.warehouse_id`,
		map[string]any{"open": openPOStatuses}).Scan(&open).Error; err != nil {
		return fmt.Errorf("rebuild stock_ongoing: %w", err)
	}
	createdAt := map[string]time.Time{}
	dayArg := metric.DayArg(tx)
	for _, o := range open {
		if o.Qty == 0 {
			continue
		}
		at, ok := createdAt[o.PurchaseOrderID]
		if !ok {
			if err := tx.Model(&model.PurchaseOrder{}).Where("id = ?", o.PurchaseOrderID).
				Select("created_at").Scan(&at).Error; err != nil {
				return fmt.Errorf("rebuild stock_ongoing: %w", err)
			}
			createdAt[o.PurchaseOrderID] = at
		}
		d, _, _ := metric.LocalDay(at)
		if err := addOngoing(tx, dayArg, d, o.WarehouseID, o.ProductID, o.Qty); err != nil {
			return fmt.Errorf("rebuild stock_ongoing: %w", err)
		}
		if err := tx.Exec(`INSERT INTO stock_ongoing_booked (purchase_order_id, product_id, warehouse_id, qty)
		VALUES (?, ?, ?, ?)`, o.PurchaseOrderID, o.ProductID, o.WarehouseID, o.Qty).Error; err != nil {
			return fmt.Errorf("rebuild stock_ongoing: %w", err)
		}
	}
	return nil
}
