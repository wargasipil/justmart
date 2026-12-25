package purchasing

import (
	"context"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"

	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
)

// An order is DONE ("Selesai", CLOSED) when two things hold together:
//
//  1. Every line is dealt with: what arrived plus what went back to the
//     supplier covers what was ordered (received_qty + returned qty >=
//     ordered_qty). A purchase return pulls received_qty down (the order goes
//     back to "Sebagian diterima"), so the goods sent back count here, or an
//     order with a return could never finish. A return is a refund, not an
//     exchange: what was sent back is not expected again.
//  2. Nothing is owed: paid_amount + returned_amount >= ordered_total.
//
// This is THE rule (v2.0.1). It used to be "status RECEIVED and paid >=
// ordered_total", checked only by PayPurchase: an order paid before its goods
// arrived stayed "Diterima" forever, and an order with a return could never
// reach paid >= ordered_total. closeIfSettled runs it inside the caller's
// transaction after every event that can finish an order (CreateReceipt,
// ReplaceReceipt through createReceiptTx, PayPurchase, CreatePurchaseReturn);
// CloseSettledOrders runs it at boot for orders older builds left stuck.
//
// Only an order with goods in (RECEIVED / PARTIALLY_RECEIVED) and a positive
// total qualifies: one whose every unit went back is SENT again (the shop may
// still want a delivery), and a zero-total order has nothing to settle.

// settledStatuses are the statuses an order can finish from.
var settledStatuses = []string{poStatusReceived, poStatusPartiallyReceived}

// isSettled reports whether po (its status and money columns as stored, read
// by the caller inside its transaction) is done under the rule above.
func isSettled(tx *gorm.DB, po *model.PurchaseOrder) (bool, error) {
	if po.Status != poStatusReceived && po.Status != poStatusPartiallyReceived {
		return false, nil
	}
	if po.OrderedTotal <= 0 || po.PaidAmount+po.ReturnedAmount < po.OrderedTotal {
		return false, nil
	}
	var items []model.PurchaseOrderItem
	if err := tx.Select("id", "ordered_qty", "received_qty", "short_qty").
		Where("purchase_order_id = ?", po.ID).Find(&items).Error; err != nil {
		return false, err
	}
	if len(items) == 0 {
		return false, nil
	}
	back, err := legacyReturnedByItem(tx, po.ID)
	if err != nil {
		return false, err
	}
	for _, it := range items {
		// Tutup PO (card BF2): short_qty is no longer expected.
		if int64(it.ReceivedQty)+back[it.ID] < int64(it.OrderedQty)-int64(it.ShortQty) {
			return false, nil
		}
	}
	return true, nil
}

// legacyReturnedByItem is the qty (BASE units) each line of order poID sent
// back through the OLD one-step return, which pulls received_qty down (a
// supplier return, card RT1, does not). Shared by isSettled and Tutup PO.
func legacyReturnedByItem(tx *gorm.DB, poID string) (map[string]int64, error) {
	type returned struct {
		PurchaseOrderItemID string
		Qty                 int64
	}
	var rows []returned
	if err := tx.Model(&model.PurchaseReturnItem{}).
		Select("purchase_order_item_id, SUM(qty) AS qty").
		Where("purchase_order_item_id IN (?)",
			tx.Model(&model.PurchaseOrderItem{}).Select("id").Where("purchase_order_id = ?", poID)).
		// Only the old one-step return pulls received_qty down; a supplier
		// return (card RT1, is_legacy = false) leaves it as received, so
		// its qty must not be counted again (nor a Disiapkan / Batal one).
		Where("purchase_return_id IN (?)",
			tx.Model(&model.PurchaseReturn{}).Select("id").Where("is_legacy = ?", true)).
		Group("purchase_order_item_id").
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	back := make(map[string]int64, len(rows))
	for _, r := range rows {
		back[r.PurchaseOrderItemID] = r.Qty
	}
	return back, nil
}

// closeIfSettled closes po (row already locked by the caller) when it is done,
// stamping closed_at = now and announcing the order to the stock report. It
// re-reads the status and money columns first: callers update them with SQL
// expressions, so the struct in hand can be stale. Reports whether it closed.
func closeIfSettled(tx *gorm.DB, po *model.PurchaseOrder) (bool, error) {
	var cur model.PurchaseOrder
	if err := tx.Select("id", "status", "ordered_total", "paid_amount", "returned_amount").
		Where("id = ?", po.ID).First(&cur).Error; err != nil {
		return false, err
	}
	ok, err := isSettled(tx, &cur)
	if err != nil || !ok {
		return false, err
	}
	if err := closeOrder(tx, po.ID, time.Now()); err != nil {
		return false, err
	}
	po.Status = poStatusClosed
	now := time.Now()
	po.ClosedAt = &now
	po.PaidAmount, po.ReturnedAmount = cur.PaidAmount, cur.ReturnedAmount
	return true, nil
}

// closeOrder marks the order CLOSED at closedAt and enqueues po_changed in tx.
// Riwayat: "Selesai", by Sistem (nobody pressed a button for it).
func closeOrder(tx *gorm.DB, poID string, closedAt time.Time) error {
	if err := enqueuePOChanged(tx, poID); err != nil {
		return err
	}
	if err := tx.Model(&model.PurchaseOrder{}).Where("id = ?", poID).Updates(map[string]any{
		"status":    poStatusClosed,
		"closed_at": closedAt,
	}).Error; err != nil {
		return err
	}
	return history.RecordSystemAt(tx, history.DocPurchaseOrder, poID, history.POClosed, nil, closedAt)
}

// CloseSettledOrders is the boot repair for orders an older build left stuck
// ("Diterima" though fully received and paid, or an order with a return that
// could never close): every order that is done under the rule above becomes
// CLOSED, closed_at = the moment of its last receipt, payment or return. It is
// idempotent (a closed order is no longer a candidate) and cheap when there is
// nothing to do: one indexed query on the money columns. Returns how many it
// closed.
func CloseSettledOrders(ctx context.Context, db *gorm.DB) (int, error) {
	var candidates []model.PurchaseOrder
	if err := db.WithContext(ctx).
		Select("id", "status", "ordered_total", "paid_amount", "returned_amount", "updated_at").
		Where("status IN ?", settledStatuses).
		Where("ordered_total > 0 AND paid_amount + returned_amount >= ordered_total").
		Order("id").
		Find(&candidates).Error; err != nil {
		return 0, fmt.Errorf("find settled orders: %w", err)
	}
	closed := 0
	for i := range candidates {
		po := candidates[i]
		err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			ok, err := isSettled(tx, &po)
			if err != nil || !ok {
				return err
			}
			at, err := lastActivity(tx, &po)
			if err != nil {
				return err
			}
			if err := closeOrder(tx, po.ID, at); err != nil {
				return err
			}
			closed++
			return nil
		})
		if err != nil {
			return closed, fmt.Errorf("close settled order %s: %w", po.ID, err)
		}
	}
	return closed, nil
}

// lastActivity is when po last changed hands: the newest of its live receipts,
// payments and returns (recorded time). Falls back to the order's updated_at.
func lastActivity(tx *gorm.DB, po *model.PurchaseOrder) (time.Time, error) {
	var latest time.Time
	type stamp struct{ CreatedAt time.Time }
	pick := func(table, extra string) error {
		var s stamp
		q := tx.Table(table).Select("created_at").Where("purchase_order_id = ?", po.ID)
		if extra != "" {
			q = q.Where(extra)
		}
		err := q.Order("created_at DESC").Limit(1).Take(&s).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		if s.CreatedAt.After(latest) {
			latest = s.CreatedAt
		}
		return nil
	}
	if err := pick("purchase_receipts", "voided_at IS NULL"); err != nil {
		return time.Time{}, err
	}
	if err := pick("supplier_payments", ""); err != nil {
		return time.Time{}, err
	}
	if err := pick("purchase_returns", ""); err != nil {
		return time.Time{}, err
	}
	if latest.IsZero() {
		latest = po.UpdatedAt
	}
	if latest.IsZero() {
		latest = time.Now()
	}
	return latest, nil
}
