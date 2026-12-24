package sale

import (
	"context"
	"errors"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	posifacev1 "github.com/justmart/backend/gen/pos_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

// RefundSale fully refunds a COMPLETED order. It flips the sale to REFUNDED,
// records the refunded amount/reason, and — when restock is requested — returns
// the goods to stock (a positive RETURN movement mirroring each of the sale's
// SALE movements) and reverses pharmacy Rx dispensing. Money-only refunds
// (restock=false) leave stock + Rx dispensing untouched. Manager-tier
// (OWNER+PHARMACIST, proto-declared). Terminal: a REFUNDED sale can't be
// refunded again.
//
// The refund time window is configurable via Settings ▸ General
// (refund_window_days in app_settings). 0 = unlimited, default 7 days.
//
// Analytics/summary/today-snapshot all filter status='COMPLETED' and COGS keys
// off type='SALE', so a refunded order drops out of revenue/COGS automatically
// and the RETURN movement is never counted as COGS.
//
// A credit sale pays back only what was received (settled_amount: down
// payment + received payments, each out of the account it came into); the
// rest is no longer owed. refund_amount stays the sale total (the revenue the
// refund takes back).
func (s *SaleService) RefundSale(
	ctx context.Context,
	req *connect.Request[posifacev1.RefundSaleRequest],
) (*connect.Response[posifacev1.RefundSaleResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	now := time.Now()

	// Read the configurable refund window BEFORE the transaction (read-only).
	windowDays, err := common.GetRefundWindowDays(ctx, s.db)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var sale model.Sale
		if err := common.RowLock(tx).Where("id = ?", req.Msg.SaleId).First(&sale).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errSaleNotFound(req.Msg.SaleId)
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		if sale.Status != saleStatusCompleted {
			return errNotCompleted(&sale)
		}
		// Refunds are time-boxed: only within the configured window of completion.
		// windowDays == 0 means unlimited (no time check).
		if windowDays > 0 {
			refundWindow := time.Duration(windowDays) * 24 * time.Hour
			if sale.CompletedAt == nil || now.Sub(*sale.CompletedAt) > refundWindow {
				return errRefundWindowPassed(&sale, windowDays, refundWindow)
			}
		} else if sale.CompletedAt == nil {
			return connect.NewError(connect.CodeInternal, errNoCompletionTime)
		}

		var items []model.SaleItem
		if err := tx.Where("sale_id = ?", sale.ID).Find(&items).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}

		// Buka / Tutup kasir (card R4): the drawer that pays the money back.
		refundShift, err := common.TillShift(tx, req.Msg.ShiftId, common.Deref(sale.WarehouseID), false)
		if err != nil {
			return err
		}
		if req.Msg.Restock {
			if err := s.restockSaleItems(tx, &sale, items, caller.UserID, req.Msg.RestockIngredients); err != nil {
				return err
			}
			// Reverse Rx dispensing only when the goods came back (money-only
			// refunds mean the patient kept the meds → dispense stands).
			if err := s.decrementRxDispensed(tx, &sale, items); err != nil {
				return err
			}
		}

		if err := tx.Model(&sale).Updates(map[string]any{
			"status":           saleStatusRefunded,
			"refunded_at":      now,
			"refund_amount":    sale.Total,
			"refund_reason":    req.Msg.Reason,
			"refund_restocked": req.Msg.Restock,
			"refund_shift_id":  refundShift,
			"refunded_by":      caller.UserID,
		}).Error; err != nil {
			return err
		}
		// Keuangan: the refund leaves the account this warehouse sends the
		// sale's payment source to (outbox, same transaction).
		if err := enqueueSaleRefunded(tx, &sale, now, caller.UserID); err != nil {
			return err
		}
		// Riwayat: "Refund N item · Rp", the lines, reason, restocked, the
		// money paid back and from which account (card HS1).
		return recordSaleRefunded(tx, caller, &sale, items, req.Msg.Reason, req.Msg.Restock)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}

	sale, err := s.loadFull(ctx, req.Msg.SaleId)
	if err != nil {
		return nil, err
	}
	out, err := s.fullToProto(ctx, sale)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&posifacev1.RefundSaleResponse{Sale: out}), nil
}

// restockSaleItems writes a positive RETURN movement mirroring each SALE
// movement the sale consumed (same batch + warehouse + linked sale_item), so the
// exact lots the FEFO allocation took are put back. Additive, so no availability
// check; locks the affected batches for consistency with the rest of the ledger.
//
// A recipe item (card R2) drew its INGREDIENTS, not itself: those movements
// are put back only with withIngredients, since a cooked dish does not go back
// on the shelf. A line sold as itself is restocked as before.
func (s *SaleService) restockSaleItems(tx *gorm.DB, sale *model.Sale, items []model.SaleItem, userID string, withIngredients bool) error {
	if len(items) == 0 {
		return nil
	}
	itemIDs := make([]string, 0, len(items))
	for i := range items {
		itemIDs = append(itemIDs, items[i].ID)
	}

	var saleMovements []model.StockMovement
	if err := tx.Where("sale_item_id IN ? AND type = ?", itemIDs, movementTypeSale).
		Find(&saleMovements).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}

	if !withIngredients && len(saleMovements) > 0 {
		lineProduct := make(map[string]string, len(items))
		for i := range items {
			lineProduct[items[i].ID] = items[i].ProductID
		}
		ids := make([]string, 0, len(saleMovements))
		for i := range saleMovements {
			ids = append(ids, saleMovements[i].BatchID)
		}
		var lots []model.Batch
		if err := tx.Select("id", "product_id").Where("id IN ?", ids).Find(&lots).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		lotProduct := make(map[string]string, len(lots))
		for _, b := range lots {
			lotProduct[b.ID] = b.ProductID
		}
		kept := saleMovements[:0]
		for _, mv := range saleMovements {
			if mv.SaleItemID != nil && lotProduct[mv.BatchID] != lineProduct[*mv.SaleItemID] {
				continue // an ingredient a recipe drew
			}
			kept = append(kept, mv)
		}
		saleMovements = kept
	}

	batchIDs := make([]string, 0, len(saleMovements))
	seen := make(map[string]struct{}, len(saleMovements))
	for i := range saleMovements {
		if _, ok := seen[saleMovements[i].BatchID]; ok {
			continue
		}
		seen[saleMovements[i].BatchID] = struct{}{}
		batchIDs = append(batchIDs, saleMovements[i].BatchID)
	}
	if err := common.LockBatchesByID(tx, batchIDs); err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}

	reason := "Refund"
	if sale.SaleNo != nil && *sale.SaleNo != "" {
		reason = "Refund " + *sale.SaleNo
	}
	for i := range saleMovements {
		mv := saleMovements[i]
		ret := model.StockMovement{
			BatchID:     mv.BatchID,
			Qty:         -mv.Qty, // SALE qty is negative → RETURN is positive
			Type:        movementTypeReturn,
			Reason:      reason,
			UserID:      userID,
			SaleItemID:  mv.SaleItemID,
			WarehouseID: mv.WarehouseID,
		}
		if err := tx.Create(&ret).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
	}
	return nil
}

// decrementRxDispensed reverses incrementRxDispensed for a restock refund: it
// subtracts the sale's per-product base qty back off prescription_items.
// dispensed_qty (floored at 0 to guard underflow). No-op when no Rx is attached.
func (s *SaleService) decrementRxDispensed(tx *gorm.DB, sale *model.Sale, items []model.SaleItem) error {
	if sale.PrescriptionID == nil || *sale.PrescriptionID == "" {
		return nil
	}

	perProduct := map[string]int32{}
	for i := range items {
		base := items[i].BaseQty
		if base <= 0 {
			base = items[i].Qty // back-compat for pre-UOM rows
		}
		perProduct[items[i].ProductID] += base
	}

	var rx model.Prescription
	if err := common.RowLock(tx).Preload("Items").
		Where("id = ?", *sale.PrescriptionID).First(&rx).Error; err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	for i := range rx.Items {
		it := &rx.Items[i]
		back, ok := perProduct[it.ProductID]
		if !ok || back == 0 {
			continue
		}
		newQty := it.DispensedQty - back
		if newQty < 0 {
			newQty = 0
		}
		if err := tx.Model(&model.PrescriptionItem{}).
			Where("id = ?", it.ID).
			Update("dispensed_qty", newQty).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
	}
	return nil
}
