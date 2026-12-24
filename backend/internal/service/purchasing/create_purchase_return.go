package purchasing

import (
	"context"
	"errors"
	"fmt"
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

// CreatePurchaseReturn records a partial "retur pembelian": received goods sent
// back to the supplier. Kept for the old screens (/lama) with its old meaning;
// since card RT1 it writes the one supplier-return model as a return that is
// already DONE (is_legacy), settled as Potong tagihan on this order. New
// screens use CreateSupplierReturn / Send / Settle instead. Per line it reverses a receipt line (one batch) with a
// negative PURCHASE_RETURN stock movement, decrements the PO item's received_qty,
// and accrues the refunded value. The PO outstanding then drops by the total
// (and may go negative = a supplier credit); a non-CLOSED PO reopens to
// PARTIALLY_RECEIVED / SENT via recomputePOStatus, then closes when the return
// leaves it settled (closeIfSettled).
func (p *PurchaseReturns) CreatePurchaseReturn(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.CreatePurchaseReturnRequest],
) (*connect.Response[purchasingifacev1.CreatePurchaseReturnResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if req.Msg.PurchaseOrderId == "" {
		return nil, errPORequired()
	}
	if len(req.Msg.Lines) == 0 {
		return nil, errs.Required("purchasing.lines_required", "lines")
	}
	if strings.TrimSpace(req.Msg.Reason) == "" {
		return nil, errs.Required("purchasing.reason_required", "reason")
	}
	returnedAt := time.Now()
	if s := strings.TrimSpace(req.Msg.ReturnedAt); s != "" {
		t, perr := time.Parse(common.DateLayout, s)
		if perr != nil {
			return nil, errDate("purchasing.returned_at_invalid", "returned_at", s)
		}
		returnedAt = t
	}

	var ret model.PurchaseReturn
	err = p.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Lock + load the PO; only POs with received goods are returnable.
		po, err := (&PurchaseOrders{db: tx}).lockByID(tx, req.Msg.PurchaseOrderId)
		if err != nil {
			return err
		}
		switch po.Status {
		case poStatusPartiallyReceived, poStatusReceived, poStatusClosed:
			// returnable
		default:
			return errNotReturnable(po)
		}

		returnNo, err := assignReturnNo(tx, time.Now())
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		now := time.Now()
		poID, supID := po.ID, po.SupplierID
		ret = model.PurchaseReturn{
			ReturnNo:        &returnNo,
			PurchaseOrderID: &poID,
			SupplierID:      &supID,
			Status:          returnDone,
			IsLegacy:        true,
			SentAt:          &now,
			SentBy:          &caller.UserID,
			DoneAt:          &now,
			WarehouseID:     po.WarehouseID,
			ReturnedAt:      returnedAt,
			ReturnedBy:      caller.UserID,
			Reason:          strings.TrimSpace(req.Msg.Reason),
			Note:            strings.TrimSpace(req.Msg.Note),
		}
		if err := tx.Create(&ret).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		settlement := model.PurchaseReturnSettlement{
			ID: ret.ID, PurchaseReturnID: ret.ID, MoneyForm: moneyBill, PurchaseOrderID: &poID,
			SettledAt: now, UserID: caller.UserID,
		}
		if err := tx.Create(&settlement).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}

		var totalRefund int64
		seen := map[string]bool{}
		for _, line := range req.Msg.Lines {
			if line.Qty <= 0 {
				return errQty()
			}
			if seen[line.PurchaseReceiptItemId] {
				return errDuplicateLine(tx, line.PurchaseReceiptItemId)
			}
			seen[line.PurchaseReceiptItemId] = true

			// Load the receipt item and confirm it belongs to this PO.
			var ri model.PurchaseReceiptItem
			if e := tx.Where("id = ?", line.PurchaseReceiptItemId).First(&ri).Error; e != nil {
				if errors.Is(e, gorm.ErrRecordNotFound) {
					return errLineNotFound("purchasing.receipt_item_not_found", "receipt_item", line.PurchaseReceiptItemId)
				}
				return connect.NewError(connect.CodeInternal, e)
			}
			var rcpt model.PurchaseReceipt
			if e := tx.Select("purchase_order_id").Where("id = ?", ri.PurchaseReceiptID).First(&rcpt).Error; e != nil {
				return connect.NewError(connect.CodeInternal, e)
			}
			if rcpt.PurchaseOrderID != po.ID {
				return errLineNotFound("purchasing.receipt_item_not_found", "receipt_item", line.PurchaseReceiptItemId)
			}
			if ri.BatchID == nil {
				return errNoBatch(tx, ri.ID)
			}
			factor := ri.UnitFactor
			if factor < 1 {
				factor = 1
			}
			baseQty := line.Qty * int32(factor)

			// Lock the batch + assert current on-hand covers it (can't return
			// units already sold / transferred away — "not spent in order").
			if e := common.LockBatchesByID(tx, []string{*ri.BatchID}); e != nil {
				return connect.NewError(connect.CodeInternal, e)
			}
			// Free qty: goods a Disiapkan supplier return holds stay put.
			onHand, e := common.FreeQtyInWarehouse(tx.WithContext(ctx), *ri.BatchID, po.WarehouseID)
			if e != nil {
				return connect.NewError(connect.CodeInternal, e)
			}
			if int64(baseQty) > onHand {
				return errReturnExceedsOnHand(tx, &ri, po.WarehouseID, onHand, line.Qty)
			}

			// Negative PURCHASE_RETURN movement (goods leave to the supplier).
			if e := tx.Create(&model.StockMovement{
				BatchID:     *ri.BatchID,
				Qty:         -baseQty,
				Type:        movementTypePurchaseReturn,
				Reason:      fmt.Sprintf("PO %s return %s", common.Deref(po.PoNo), returnNo),
				UserID:      caller.UserID,
				WarehouseID: po.WarehouseID,
			}).Error; e != nil {
				return connect.NewError(connect.CodeInternal, e)
			}

			// Credit whole packs at the lot's exact pack cost (one box = Rp
			// 65.000) instead of base qty x the rounded per-base cost (30 x
			// 2.167 = 65.010) -- the rounding that made restock totals drift
			// from the faktur. Qty is always in the receipt line's unit, so when
			// that unit is the lot's pack every returned unit is a whole pack.
			// Lots without an exact pack cost (0/0) keep the per-base credit.
			lineRefund := int64(baseQty) * ri.UnitCostPrice
			var lot model.Batch
			if e := tx.Select("cost_pack_price", "cost_pack_factor").
				Where("id = ?", *ri.BatchID).First(&lot).Error; e != nil {
				return connect.NewError(connect.CodeInternal, e)
			}
			if lot.CostPackPrice > 0 && lot.CostPackFactor == factor {
				lineRefund = int64(line.Qty) * lot.CostPackPrice
			}
			totalRefund += lineRefund
			riID, poiID := ri.ID, ri.PurchaseOrderItemID
			if e := tx.Create(&model.PurchaseReturnItem{
				PurchaseReturnID:      ret.ID,
				PurchaseReceiptItemID: &riID,
				PurchaseOrderItemID:   &poiID,
				Reason:                strings.TrimSpace(req.Msg.Reason),
				Value:                 lineRefund,
				SettlementID:          &settlement.ID,
				SettleKind:            settleMoney,
				SettledAmount:         lineRefund,
				ProductID:             ri.ProductID,
				BatchID:               *ri.BatchID,
				Qty:                   baseQty,
				UnitCostPrice:         ri.UnitCostPrice,
				UnitName:              ri.UnitName,
				UnitFactor:            factor,
			}).Error; e != nil {
				return connect.NewError(connect.CodeInternal, e)
			}

			// Net received drops by the returned base qty.
			if e := tx.Model(&model.PurchaseOrderItem{}).
				Where("id = ?", ri.PurchaseOrderItemID).
				Update("received_qty", gorm.Expr("received_qty - ?", baseQty)).Error; e != nil {
				return connect.NewError(connect.CodeInternal, e)
			}
		}

		ret.RefundAmount = totalRefund
		if e := tx.Model(&ret).Update("refund_amount", totalRefund).Error; e != nil {
			return connect.NewError(connect.CodeInternal, e)
		}
		if e := tx.Model(&settlement).Update("money_amount", totalRefund).Error; e != nil {
			return connect.NewError(connect.CodeInternal, e)
		}
		if e := tx.Model(&model.PurchaseOrder{}).Where("id = ?", po.ID).
			Update("returned_amount", gorm.Expr("returned_amount + ?", totalRefund)).Error; e != nil {
			return connect.NewError(connect.CodeInternal, e)
		}

		// Reopen a non-CLOSED PO to reflect the reduced received_qty; CLOSED stays
		// CLOSED (settled) and just carries the supplier credit.
		if e := recomputePOStatus(tx, po); e != nil {
			return connect.NewError(connect.CodeInternal, e)
		}
		// Riwayat: "Retur RTN-x · nilai", on the order (before its Selesai).
		if e := recordPO(ctx, tx, po.ID, history.POReturned, history.D{
			"return_no": returnNo, "return_id": ret.ID, "value": totalRefund, "reason": ret.Reason,
		}); e != nil {
			return e
		}
		// A return can be what leaves nothing owed and every line dealt with
		// (settle.go): the order is then done.
		if _, e := closeIfSettled(tx, po); e != nil {
			return connect.NewError(connect.CodeInternal, e)
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}

	full, err := p.fullProto(ctx, ret.ID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&purchasingifacev1.CreatePurchaseReturnResponse{
		PurchaseReturn: full,
	}), nil
}
