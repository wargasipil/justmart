package sale

import (
	"context"
	"fmt"
	"slices"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/metric"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// THE SALE REPORT TABLES (CLAUDE.md "Analytics revamp", migrations 00067 and 00069): sale_daily_reports (Sales),
// sale_item_daily_reports (Product sales) and sale_refund_daily_reports (Refunds), one row per cell, a cell being one
// LOCAL day of one warehouse and cashier (and customer / product). A completed sale adds to the cells of the day it was
// completed; a refund takes the whole sale back on the day it was refunded (owner 2026-12-08), so a past day never
// changes, and counts as a refund on that same day.
//
// sale_report, a subscriber of sale_completed and sale_refunded, keeps them: each event RECOMPUTES the cells its sale
// touches from the sales tables. A redelivered, reordered or late event therefore lands the same figures; it can never
// count twice. RebuildReports / RebuildRefundReports are the same sums over every sale, run at boot when their tables
// were never built or were built by an older version of their logic (saleReportVersion / refundReportVersion).

const (
	// ReportSubscriber is the sale report's name on the event bus.
	ReportSubscriber = "sale_report"

	saleReportName = "sale"
	// saleReportVersion: bump when the cell sums change, so every install rebuilds its history at the next boot.
	saleReportVersion = 1

	// The Refunds table is built apart from the other two, so an install that already built them builds only it.
	refundReportName = "sale_refund"
	// refundReportVersion: bump when the refund cell sums change.
	refundReportVersion = 1
)

// RegisterEventHandlers subscribes the sale report to the sale events.
func (a *SaleAnalytic) RegisterEventHandlers(reg *events.Registry) {
	reg.Handle(ReportSubscriber, events.TopicSaleCompleted, a.onSaleEvent)
	reg.Handle(ReportSubscriber, events.TopicSaleRefunded, a.onSaleEvent)
	reg.Handle(ReportSubscriber, events.TopicBatchCostChanged, a.onBatchCostChanged)
}

func (a *SaleAnalytic) onSaleEvent(_ context.Context, tx *gorm.DB, ev events.Event) error {
	var p struct {
		SaleID string `json:"sale_id"`
	}
	if err := ev.Decode(&p); err != nil {
		return err
	}
	return foldSale(tx, p.SaleID)
}

// onBatchCostChanged recomputes the cells whose cost of goods sold uses a lot whose cost was corrected: the Sales cell
// and the lot's Product sales cells of every sale that sold from it, on its completion day and, once refunded, its
// refund day. The Refunds cells hold no cost, so they are left alone.
//
// Each DISTINCT cell is recomputed ONCE. A cell's recompute sums every sale in it, so recomputing it once per sale of
// the lot (what foldSale per sale did) grows with the square of the sales in a busy cell: 800 sales of one lot in one
// day took 60 s on Postgres, holding the bus's sale_report lock, so every warehouse's Sales and Refunds folds waited.
func (a *SaleAnalytic) onBatchCostChanged(_ context.Context, tx *gorm.DB, ev events.Event) error {
	var p events.BatchCostChanged
	if err := ev.Decode(&p); err != nil {
		return err
	}
	// One row per line that drew from the lot, with its sale's cell coordinates (the filter is foldSale's: only a
	// completed or refunded sale of a warehouse is in a report). Driven from the lot's movements, so the index on
	// stock_movements.batch_id narrows it, never a scan of every sale.
	var lines []struct {
		WarehouseID   string
		CashierUserID string
		CustomerID    *string
		ProductID     string
		CompletedAt   time.Time
		RefundedAt    *time.Time
	}
	if err := tx.Raw(`SELECT s.warehouse_id, s.cashier_user_id, s.customer_id, si.product_id, s.completed_at, s.refunded_at
	  FROM stock_movements sm
	  JOIN sale_items si ON si.id = sm.sale_item_id
	  JOIN sales s ON s.id = si.sale_id
	 WHERE sm.batch_id = ? AND sm.type = 'SALE'
	   AND s.status IN (`+statusList(saleStatusCompleted, saleStatusRefunded)+`)
	   AND s.completed_at IS NOT NULL AND s.warehouse_id IS NOT NULL`, p.BatchID).
		Scan(&lines).Error; err != nil {
		return err
	}

	type saleKey struct{ day, warehouseID, userID, customerID string }
	type itemKey struct{ day, warehouseID, userID string }
	var saleCells, itemCells []saleCell
	seenSale, seenItem := map[saleKey]bool{}, map[itemKey]bool{}
	var products []string // the lot's product (as its lines name it)
	for _, l := range lines {
		if !slices.Contains(products, l.ProductID) {
			products = append(products, l.ProductID)
		}
		moments := []time.Time{l.CompletedAt}
		if l.RefundedAt != nil {
			moments = append(moments, *l.RefundedAt)
		}
		for _, at := range moments {
			day, start, end := metric.LocalDay(at)
			cell := saleCell{day: day, start: start, end: end, warehouseID: l.WarehouseID, userID: l.CashierUserID,
				customerID: common.Deref(l.CustomerID)}
			if k := (saleKey{day, cell.warehouseID, cell.userID, cell.customerID}); !seenSale[k] {
				seenSale[k] = true
				saleCells = append(saleCells, cell)
			}
			if k := (itemKey{day, cell.warehouseID, cell.userID}); !seenItem[k] {
				seenItem[k] = true
				itemCells = append(itemCells, cell)
			}
		}
	}
	for _, cell := range saleCells {
		if err := recomputeSaleCell(tx, cell); err != nil {
			return fmt.Errorf("sale report: %w", err)
		}
	}
	for _, cell := range itemCells {
		if err := recomputeItemCells(tx, cell, products); err != nil {
			return fmt.Errorf("sale item report: %w", err)
		}
	}
	return nil
}

// EnsureReports rebuilds the sale report tables at boot when they were never built or were built by older logic: the
// Sales and Product sales pair, then the Refunds table, each on its own version. It says whether either was rebuilt.
func EnsureReports(ctx context.Context, db *gorm.DB) (bool, error) {
	sales, err := metric.EnsureBuilt(ctx, db, saleReportName, saleReportVersion, RebuildReports)
	if err != nil {
		return false, err
	}
	refunds, err := metric.EnsureBuilt(ctx, db, refundReportName, refundReportVersion, RebuildRefundReports)
	if err != nil {
		return false, err
	}
	return sales || refunds, nil
}

// saleReportAsOf is the sale report's "as of": every sale event created before it has been folded.
func saleReportAsOf(db *gorm.DB) (int64, error) {
	t, err := events.FoldedUpTo(db, ReportSubscriber, events.TopicSaleCompleted, events.TopicSaleRefunded,
		events.TopicBatchCostChanged)
	if err != nil {
		return 0, err
	}
	return t.Unix(), nil
}

// foldSale recomputes every cell a sale touches: its completion day's and, once refunded, its refund day's (where the
// refund also counts in the Refunds cell).
func foldSale(tx *gorm.DB, saleID string) error {
	var s struct {
		WarehouseID   *string
		CashierUserID string
		CustomerID    *string
		Status        string
		CompletedAt   *time.Time
		RefundedAt    *time.Time
	}
	res := tx.Model(&model.Sale{}).Where("id = ?", saleID).
		Select("warehouse_id, cashier_user_id, customer_id, status, completed_at, refunded_at").Limit(1).Scan(&s)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 || s.CompletedAt == nil || s.WarehouseID == nil ||
		(s.Status != saleStatusCompleted && s.Status != saleStatusRefunded) {
		return nil // nothing a report counts
	}

	var products []string
	if err := tx.Model(&model.SaleItem{}).Where("sale_id = ?", saleID).Distinct().Pluck("product_id", &products).Error; err != nil {
		return err
	}

	moments := []time.Time{*s.CompletedAt}
	if s.RefundedAt != nil {
		moments = append(moments, *s.RefundedAt)
	}
	for _, at := range moments {
		day, start, end := metric.LocalDay(at)
		cell := saleCell{day: day, start: start, end: end, warehouseID: *s.WarehouseID, userID: s.CashierUserID,
			customerID: common.Deref(s.CustomerID)}
		if err := recomputeSaleCell(tx, cell); err != nil {
			return fmt.Errorf("sale report: %w", err)
		}
		if err := recomputeItemCells(tx, cell, products); err != nil {
			return fmt.Errorf("sale item report: %w", err)
		}
	}
	if s.Status == saleStatusRefunded && s.RefundedAt != nil {
		day, start, end := metric.LocalDay(*s.RefundedAt)
		cell := saleCell{day: day, start: start, end: end, warehouseID: *s.WarehouseID, userID: s.CashierUserID,
			customerID: common.Deref(s.CustomerID)}
		if err := recomputeRefundCell(tx, cell); err != nil {
			return fmt.Errorf("sale refund report: %w", err)
		}
	}
	return nil
}

type saleCell struct {
	day                             string
	start, end                      time.Time
	warehouseID, userID, customerID string
}

func statusList(statuses ...string) string {
	out := ""
	for i, s := range statuses {
		if i > 0 {
			out += ", "
		}
		out += "'" + s + "'"
	}
	return out
}

// saleContribSQL lists what each sale adds to its Sales cell: + on the day it was completed, − on the day it was
// refunded. completedWhere / refundedWhere narrow the sales of each part ("" = every sale).
func saleContribSQL(db *gorm.DB, completedWhere, refundedWhere string) string {
	cogs := `(SELECT COALESCE(SUM(ABS(sm.qty) * COALESCE(b.cost_price, 0)), 0)
	           FROM sale_items si
	           JOIN stock_movements sm ON sm.sale_item_id = si.id AND sm.type = 'SALE'
	           JOIN batches b ON b.id = sm.batch_id
	          WHERE si.sale_id = s.id)`
	discount := `(s.cart_discount + (SELECT COALESCE(SUM(si.line_discount), 0) FROM sale_items si WHERE si.sale_id = s.id))`
	part := func(at, sign, where string) string {
		return fmt.Sprintf(`SELECT %s AS day, s.warehouse_id AS warehouse_id, s.cashier_user_id AS user_id,
		       COALESCE(CAST(s.customer_id AS TEXT), '') AS customer_id,
		       %s s.total AS revenue, %s %s AS cogs, %s 1 AS sales_count, %s s.biaya_jasa AS service_fee,
		       %s %s AS discount, %s s.service_charge AS service_charge
		  FROM sales s
		 WHERE s.%s IS NOT NULL AND s.warehouse_id IS NOT NULL AND %s`,
			common.LocalDayKeyExpr(db, "s."+at), sign, sign, cogs, sign, sign, sign, discount, sign, at, where)
	}
	return part("completed_at", "", "s.status IN ("+statusList(saleStatusCompleted, saleStatusRefunded)+")"+completedWhere) +
		"\nUNION ALL\n" +
		part("refunded_at", "-", "s.status = '"+saleStatusRefunded+"'"+refundedWhere)
}

// itemContribSQL lists what each sale line adds to its Product sales cell, signed like saleContribSQL.
func itemContribSQL(db *gorm.DB, completedWhere, refundedWhere string) string {
	cogs := `(SELECT COALESCE(SUM(ABS(sm.qty) * COALESCE(b.cost_price, 0)), 0)
	           FROM stock_movements sm
	           JOIN batches b ON b.id = sm.batch_id
	          WHERE sm.sale_item_id = si.id AND sm.type = 'SALE')`
	part := func(at, sign, where string) string {
		return fmt.Sprintf(`SELECT %s AS day, s.warehouse_id AS warehouse_id, si.product_id AS product_id,
		       s.cashier_user_id AS user_id,
		       %s si.line_total AS item_revenue, %s %s AS cogs, %s si.base_qty AS qty_sold
		  FROM sale_items si
		  JOIN sales s ON s.id = si.sale_id
		 WHERE s.%s IS NOT NULL AND s.warehouse_id IS NOT NULL AND %s`,
			common.LocalDayKeyExpr(db, "s."+at), sign, sign, cogs, sign, at, where)
	}
	return part("completed_at", "", "s.status IN ("+statusList(saleStatusCompleted, saleStatusRefunded)+")"+completedWhere) +
		"\nUNION ALL\n" +
		part("refunded_at", "-", "s.status = '"+saleStatusRefunded+"'"+refundedWhere)
}

type saleSums struct {
	Revenue       int64
	Cogs          int64
	SalesCount    int64
	ServiceFee    int64
	Discount      int64
	ServiceCharge int64
}

func (s saleSums) zero() bool { return s == saleSums{} }

const cellScope = ` AND s.warehouse_id = @wh AND s.cashier_user_id = @user`

func recomputeSaleCell(tx *gorm.DB, c saleCell) error {
	scope := cellScope + ` AND COALESCE(CAST(s.customer_id AS TEXT), '') = @customer`
	var sums saleSums
	err := tx.Raw(`SELECT COALESCE(SUM(revenue), 0) AS revenue, COALESCE(SUM(cogs), 0) AS cogs,
	       COALESCE(SUM(sales_count), 0) AS sales_count, COALESCE(SUM(service_fee), 0) AS service_fee,
	       COALESCE(SUM(discount), 0) AS discount, COALESCE(SUM(service_charge), 0) AS service_charge
	  FROM (`+saleContribSQL(tx,
		scope+` AND s.completed_at >= @start AND s.completed_at < @end`,
		scope+` AND s.refunded_at >= @start AND s.refunded_at < @end`)+`) c`,
		map[string]any{"wh": c.warehouseID, "user": c.userID, "customer": c.customerID, "start": c.start, "end": c.end}).
		Scan(&sums).Error
	if err != nil {
		return err
	}
	day := metric.DayArg(tx)
	if err := tx.Exec(`DELETE FROM sale_daily_reports
	     WHERE warehouse_id = ? AND day = `+day+` AND user_id = ? AND customer_id = ?`,
		c.warehouseID, c.day, c.userID, c.customerID).Error; err != nil {
		return err
	}
	if sums.zero() {
		return nil
	}
	return tx.Exec(`INSERT INTO sale_daily_reports
	       (day, warehouse_id, user_id, customer_id, revenue, cogs, sales_count, service_fee, discount, service_charge)
	VALUES (`+day+`, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		c.day, c.warehouseID, c.userID, c.customerID,
		sums.Revenue, sums.Cogs, sums.SalesCount, sums.ServiceFee, sums.Discount, sums.ServiceCharge).Error
}

type itemSums struct {
	ProductID   string
	ItemRevenue int64
	Cogs        int64
	QtySold     int64
}

func recomputeItemCells(tx *gorm.DB, c saleCell, products []string) error {
	if len(products) == 0 {
		return nil
	}
	scope := cellScope + ` AND si.product_id IN @products`
	var rows []itemSums
	err := tx.Raw(`SELECT product_id, COALESCE(SUM(item_revenue), 0) AS item_revenue, COALESCE(SUM(cogs), 0) AS cogs,
	       COALESCE(SUM(qty_sold), 0) AS qty_sold
	  FROM (`+itemContribSQL(tx,
		scope+` AND s.completed_at >= @start AND s.completed_at < @end`,
		scope+` AND s.refunded_at >= @start AND s.refunded_at < @end`)+`) c
	 GROUP BY product_id`,
		map[string]any{"wh": c.warehouseID, "user": c.userID, "products": products, "start": c.start, "end": c.end}).
		Scan(&rows).Error
	if err != nil {
		return err
	}
	day := metric.DayArg(tx)
	if err := tx.Exec(`DELETE FROM sale_item_daily_reports
	     WHERE warehouse_id = ? AND day = `+day+` AND user_id = ? AND product_id IN ?`,
		c.warehouseID, c.day, c.userID, products).Error; err != nil {
		return err
	}
	for _, r := range rows {
		if r.ItemRevenue == 0 && r.Cogs == 0 && r.QtySold == 0 {
			continue
		}
		if err := tx.Exec(`INSERT INTO sale_item_daily_reports
		       (day, warehouse_id, product_id, user_id, item_revenue, cogs, qty_sold)
		VALUES (`+day+`, ?, ?, ?, ?, ?, ?)`,
			c.day, c.warehouseID, r.ProductID, c.userID, r.ItemRevenue, r.Cogs, r.QtySold).Error; err != nil {
			return err
		}
	}
	return nil
}

// refundContribSQL lists what each refunded sale adds to its Refunds cell, on the local day it was refunded: one
// refund, its amount, and one restocked refund when its goods went back to stock. where narrows the sales ("" = every
// refunded sale).
func refundContribSQL(db *gorm.DB, where string) string {
	return fmt.Sprintf(`SELECT %s AS day, s.warehouse_id AS warehouse_id, s.cashier_user_id AS user_id,
	       COALESCE(CAST(s.customer_id AS TEXT), '') AS customer_id,
	       1 AS refund_count, s.refund_amount AS refund_amount,
	       CASE WHEN s.refund_restocked THEN 1 ELSE 0 END AS restocked_count
	  FROM sales s
	 WHERE s.status = '%s' AND s.refunded_at IS NOT NULL AND s.completed_at IS NOT NULL
	   AND s.warehouse_id IS NOT NULL%s`,
		common.LocalDayKeyExpr(db, "s.refunded_at"), saleStatusRefunded, where)
}

type refundSums struct {
	RefundCount    int64
	RefundAmount   int64
	RestockedCount int64
}

// recomputeRefundCell rewrites one Refunds cell from the sales refunded in it. The cell holds at least the refund that
// asked for it (every refund counts one), so it is always written back.
func recomputeRefundCell(tx *gorm.DB, c saleCell) error {
	scope := cellScope + ` AND COALESCE(CAST(s.customer_id AS TEXT), '') = @customer` +
		` AND s.refunded_at >= @start AND s.refunded_at < @end`
	var sums refundSums
	err := tx.Raw(`SELECT COALESCE(SUM(refund_count), 0) AS refund_count, COALESCE(SUM(refund_amount), 0) AS refund_amount,
	       COALESCE(SUM(restocked_count), 0) AS restocked_count
	  FROM (`+refundContribSQL(tx, scope)+`) c`,
		map[string]any{"wh": c.warehouseID, "user": c.userID, "customer": c.customerID, "start": c.start, "end": c.end}).
		Scan(&sums).Error
	if err != nil {
		return err
	}
	day := metric.DayArg(tx)
	if err := tx.Exec(`DELETE FROM sale_refund_daily_reports
	     WHERE warehouse_id = ? AND day = `+day+` AND user_id = ? AND customer_id = ?`,
		c.warehouseID, c.day, c.userID, c.customerID).Error; err != nil {
		return err
	}
	return tx.Exec(`INSERT INTO sale_refund_daily_reports
	       (day, warehouse_id, user_id, customer_id, refund_count, refund_amount, restocked_count)
	VALUES (`+day+`, ?, ?, ?, ?, ?, ?)`,
		c.day, c.warehouseID, c.userID, c.customerID, sums.RefundCount, sums.RefundAmount, sums.RestockedCount).Error
}

// RebuildReports recomputes the Sales and Product sales tables from the sales tables, every day of history. It runs in
// tx (the caller's transaction) and is the same sums the fold computes per cell.
func RebuildReports(tx *gorm.DB) error {
	for _, table := range []string{"sale_daily_reports", "sale_item_daily_reports"} {
		if err := tx.Exec("DELETE FROM " + table).Error; err != nil {
			return err
		}
	}
	err := tx.Exec(`INSERT INTO sale_daily_reports
	       (day, warehouse_id, user_id, customer_id, revenue, cogs, sales_count, service_fee, discount, service_charge)
	SELECT ` + metric.DayValue(tx, "c.day") + `, c.warehouse_id, c.user_id, c.customer_id,
	       SUM(c.revenue), SUM(c.cogs), SUM(c.sales_count), SUM(c.service_fee), SUM(c.discount), SUM(c.service_charge)
	  FROM (` + saleContribSQL(tx, "", "") + `) c
	 GROUP BY c.day, c.warehouse_id, c.user_id, c.customer_id
	HAVING SUM(c.revenue) <> 0 OR SUM(c.cogs) <> 0 OR SUM(c.sales_count) <> 0
	    OR SUM(c.service_fee) <> 0 OR SUM(c.discount) <> 0 OR SUM(c.service_charge) <> 0`).Error
	if err != nil {
		return fmt.Errorf("rebuild sale_daily_reports: %w", err)
	}
	err = tx.Exec(`INSERT INTO sale_item_daily_reports
	       (day, warehouse_id, product_id, user_id, item_revenue, cogs, qty_sold)
	SELECT ` + metric.DayValue(tx, "c.day") + `, c.warehouse_id, c.product_id, c.user_id,
	       SUM(c.item_revenue), SUM(c.cogs), SUM(c.qty_sold)
	  FROM (` + itemContribSQL(tx, "", "") + `) c
	 GROUP BY c.day, c.warehouse_id, c.product_id, c.user_id
	HAVING SUM(c.item_revenue) <> 0 OR SUM(c.cogs) <> 0 OR SUM(c.qty_sold) <> 0`).Error
	if err != nil {
		return fmt.Errorf("rebuild sale_item_daily_reports: %w", err)
	}
	return nil
}

// RebuildRefundReports recomputes the Refunds table from the sales table, every day of history, in tx. It is the same
// sums the fold computes per cell (every group holds at least one refund, so none is all zero).
func RebuildRefundReports(tx *gorm.DB) error {
	if err := tx.Exec("DELETE FROM sale_refund_daily_reports").Error; err != nil {
		return err
	}
	err := tx.Exec(`INSERT INTO sale_refund_daily_reports
	       (day, warehouse_id, user_id, customer_id, refund_count, refund_amount, restocked_count)
	SELECT ` + metric.DayValue(tx, "c.day") + `, c.warehouse_id, c.user_id, c.customer_id,
	       SUM(c.refund_count), SUM(c.refund_amount), SUM(c.restocked_count)
	  FROM (` + refundContribSQL(tx, "") + `) c
	 GROUP BY c.day, c.warehouse_id, c.user_id, c.customer_id`).Error
	if err != nil {
		return fmt.Errorf("rebuild sale_refund_daily_reports: %w", err)
	}
	return nil
}
