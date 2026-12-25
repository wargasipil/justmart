package purchasing

import (
	"context"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// ClosePurchaseOrder is "Tutup PO" (card BF2, v2.1.1): a partly received
// restock order whose supplier will not send the rest is closed with what
// came in. Up to v2.1.0 such an order stayed "Sebagian diterima" forever: it
// could not be cancelled (goods came in), edited or finished.
//
// What it does, in one transaction:
//   - every line keeps what arrived (received_qty, plus what an old one-step
//     return sent back, which already pulled received_qty down); the rest is
//     no longer expected and kept in short_qty (ordered_qty stays what was
//     ordered: expected = ordered_qty - short_qty);
//   - the line's NET subtotal is scaled to what it keeps (round half up), the
//     order discount scales with the subtotal, PPN is recomputed: the bill
//     (ordered_total) becomes what was received;
//   - payments already made stay; an order paid beyond the new bill shows a
//     supplier credit like any other (outstanding < 0);
//   - the order becomes "Diterima" (nothing more is expected), and Selesai at
//     once when nothing is owed (closeIfSettled, the v2.0.1 rule);
//   - a Riwayat line names the reason, the cut lines and the bill before/after.
//
// Refused: a reason is required; an order nothing came in on yet (Draf /
// Dikirim) is cancelled instead (purchasing.close_nothing_received); any
// other status is not closable (purchasing.not_closable). After it, the
// order's receipts can no longer be cancelled or changed (a wrong delivery is
// corrected with a supplier return) and no further delivery is accepted.
func (p *PurchaseOrders) ClosePurchaseOrder(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.ClosePurchaseOrderRequest],
) (*connect.Response[purchasingifacev1.ClosePurchaseOrderResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	reason := strings.TrimSpace(req.Msg.Reason)
	if reason == "" {
		return nil, errs.Required("purchasing.reason_required", "reason")
	}
	err = p.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		po, err := p.lockByID(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		return shortClose(ctx, tx, po, caller.UserID, reason, time.Now())
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	full, err := p.loadFull(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	order, err := p.orderToProto(ctx, full)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&purchasingifacev1.ClosePurchaseOrderResponse{Order: order}), nil
}

// shortClose is ClosePurchaseOrder's work on a locked order.
func shortClose(ctx context.Context, tx *gorm.DB, po *model.PurchaseOrder, userID, reason string, now time.Time) error {
	switch po.Status {
	case poStatusPartiallyReceived:
		// closable
	case poStatusDraft, poStatusSent:
		return errCloseNothingReceived(po)
	default:
		return errNotClosable(po)
	}
	var items []model.PurchaseOrderItem
	if err := tx.Where("purchase_order_id = ?", po.ID).Order("id").Find(&items).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	back, err := legacyReturnedByItem(tx, po.ID)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	var kept int64
	for _, it := range items {
		kept += int64(it.ReceivedQty) + back[it.ID]
	}
	if kept <= 0 {
		return errCloseNothingReceived(po)
	}

	oldTotal := po.OrderedTotal
	var oldSub, newSub int64
	var histLines []history.D
	var histProducts []string
	for i := range items {
		it := &items[i]
		oldSub += it.Subtotal
		expected := int64(it.OrderedQty) - int64(it.ShortQty)
		keep := int64(it.ReceivedQty) + back[it.ID]
		if keep > expected {
			keep = expected
		}
		short := expected - keep
		if short > 0 {
			sub := scaleHalfUp(it.Subtotal, keep, expected)
			if err := tx.Model(&model.PurchaseOrderItem{}).Where("id = ?", it.ID).Updates(map[string]any{
				"short_qty": int64(it.ShortQty) + short,
				"subtotal":  sub,
			}).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			qty, unit := shortInLineUnit(tx, it, short)
			histLines = append(histLines, history.D{"product_id": it.ProductID, "qty": qty, "unit": unit})
			histProducts = append(histProducts, it.ProductID)
			it.ShortQty += int32(short)
			it.Subtotal = sub
		}
		newSub += it.Subtotal
	}

	cart := po.CartDiscount
	if oldSub > 0 {
		cart = scaleHalfUp(po.CartDiscount, newSub, oldSub)
	}
	subtotal, cartDiscount, _, ppn, total := computePOTotals(items, cart, po.PpnEnabled, po.PpnRate)
	if err := tx.Model(&model.PurchaseOrder{}).Where("id = ?", po.ID).Updates(map[string]any{
		"subtotal":           subtotal,
		"cart_discount":      cartDiscount,
		"ppn_amount":         ppn,
		"ordered_total":      total,
		"short_closed_at":    now,
		"short_closed_by":    userID,
		"short_close_reason": reason,
	}).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	po.Subtotal, po.CartDiscount, po.PpnAmount, po.OrderedTotal = subtotal, cartDiscount, ppn, total
	po.ShortClosedAt, po.ShortCloseReason = &now, reason
	// Nothing more is expected: "Diterima" (recomputePOStatus reads the
	// short close), and the stock report hears the order changed.
	if err := recomputePOStatus(tx, po); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}

	names := productNames(tx, histProducts)
	for _, l := range histLines {
		l["product"] = names[l["product_id"].(string)]
		delete(l, "product_id")
	}
	if err := recordPO(ctx, tx, po.ID, history.POShortClosed, history.D{
		"reason":      reason,
		"lines":       histLines,
		"old_total":   oldTotal,
		"total":       total,
		"outstanding": total - po.PaidAmount - po.ReturnedAmount,
	}); err != nil {
		return err
	}
	// Selesai at once when nothing is owed (settle.go).
	if _, err := closeIfSettled(tx, po); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	return nil
}

// scaleHalfUp is v * num / den rounded half up (den > 0, values >= 0).
func scaleHalfUp(v, num, den int64) int64 {
	if den <= 0 {
		return v
	}
	return (v*num + den/2) / den
}

// shortInLineUnit says a cut qty (BASE units) in the line's purchase unit when
// it is whole packs of it, otherwise in the product's base unit.
func shortInLineUnit(tx *gorm.DB, it *model.PurchaseOrderItem, short int64) (int64, string) {
	if it.UnitFactor > 1 && short%it.UnitFactor == 0 {
		return short / it.UnitFactor, it.UnitName
	}
	if it.UnitFactor <= 1 && it.UnitName != "" {
		return short, it.UnitName
	}
	var base model.ProductUnit
	_ = tx.Select("id", "name").Where("product_id = ? AND is_base", it.ProductID).Limit(1).Find(&base).Error
	return short, base.Name
}
