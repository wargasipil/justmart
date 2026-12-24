package purchasing

import (
	"context"
	"errors"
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

// CreateSupplierReturn starts a supplier return in Disiapkan (card RT1): the
// lines' qty is held on their lots (not sellable, not transferable, still the
// shop's stock), nothing moves yet. ONE supplier per return: lots of another
// supplier are refused, lots with no supplier join this return.
func (p *PurchaseReturns) CreateSupplierReturn(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.CreateSupplierReturnRequest],
) (*connect.Response[purchasingifacev1.CreateSupplierReturnResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if len(req.Msg.Lines) == 0 {
		return nil, errs.Required("purchasing.lines_required", "lines")
	}
	returnedAt := time.Now()
	if s := strings.TrimSpace(req.Msg.ReturnedAt); s != "" {
		t, perr := time.Parse(common.DateLayout, s)
		if perr != nil {
			return nil, errDate("purchasing.returned_at_invalid", "returned_at", s)
		}
		returnedAt = t
	}
	warehouseID := strings.TrimSpace(req.Msg.WarehouseId)
	if warehouseID == "" {
		if warehouseID, err = common.ResolveWarehouse(ctx, p.db, caller); err != nil {
			return nil, err
		}
	} else {
		var n int64
		if err := p.db.WithContext(ctx).Model(&model.Warehouse{}).Where("id = ?", warehouseID).Count(&n).Error; err != nil {
			return nil, connect.NewError(connect.CodeInternal, err)
		}
		if n == 0 {
			return nil, errs.NotFound("purchasing.warehouse_not_found", "warehouse", warehouseID, "")
		}
	}

	var retID string
	err = p.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		ids := make([]string, 0, len(req.Msg.Lines))
		for _, l := range req.Msg.Lines {
			if strings.TrimSpace(l.BatchId) == "" {
				return errs.Required("purchasing.batch_required", "batch_id")
			}
			ids = append(ids, l.BatchId)
		}
		if err := common.LockBatchesByID(tx, common.DedupeIDs(ids)); err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		var lots []model.Batch
		if err := tx.Where("id IN ?", ids).Find(&lots).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		lotByID := map[string]*model.Batch{}
		for i := range lots {
			lotByID[lots[i].ID] = &lots[i]
		}

		// One supplier: the one asked for, else the lots'.
		supplierID := strings.TrimSpace(req.Msg.SupplierId)
		if supplierID == "" {
			for _, l := range req.Msg.Lines {
				if lot := lotByID[l.BatchId]; lot != nil && lot.SupplierID != nil {
					supplierID = *lot.SupplierID
					break
				}
			}
		}
		if supplierID == "" {
			return errs.Required("purchasing.supplier_required", "supplier_id")
		}
		var sup model.Supplier
		if err := tx.Select("id, name").Where("id = ?", supplierID).First(&sup).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return errs404Supplier(supplierID)
			}
			return connect.NewError(connect.CodeInternal, err)
		}
		var poID *string
		if id := strings.TrimSpace(req.Msg.PurchaseOrderId); id != "" {
			var po model.PurchaseOrder
			if err := tx.Select("id, supplier_id").Where("id = ?", id).First(&po).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					return errPONotFound(id)
				}
				return connect.NewError(connect.CodeInternal, err)
			}
			poID = &po.ID
		}

		returnNo, err := assignReturnNo(tx, time.Now())
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		ret := model.PurchaseReturn{
			ReturnNo:        &returnNo,
			PurchaseOrderID: poID,
			SupplierID:      &supplierID,
			WarehouseID:     warehouseID,
			ReturnedAt:      returnedAt,
			ReturnedBy:      caller.UserID,
			Note:            strings.TrimSpace(req.Msg.Note),
			Status:          returnPrepared,
		}
		if err := tx.Create(&ret).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		retID = ret.ID

		var total int64
		seen := map[string]bool{}
		for _, l := range req.Msg.Lines {
			lot := lotByID[l.BatchId]
			if lot == nil {
				return errs.NotFound("purchasing.batch_not_found", "batch", l.BatchId, "")
			}
			if seen[lot.ID] {
				return errDuplicateBatch(tx, lot)
			}
			seen[lot.ID] = true
			if lot.SupplierID != nil && *lot.SupplierID != supplierID {
				return errSupplierMismatch(tx, lot, supplierID)
			}
			if l.Qty <= 0 {
				return errQty()
			}
			reason, ok := reasonToStored[l.Reason]
			if !ok {
				return errs.Required("purchasing.reason_required", "reason")
			}
			unit, err := returnUnit(tx, lot.ProductID, l.ProductUnitId)
			if err != nil {
				return err
			}
			base := int64(l.Qty) * unit.Factor
			free, err := common.FreeQtyInWarehouse(tx, lot.ID, warehouseID)
			if err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			if base > free {
				short := common.LotShort(tx, lot.ID, warehouseID, free, base)
				if unit.Factor > 1 && free%unit.Factor == 0 {
					short.UnitName, short.Available, short.Requested = unit.Name, free/unit.Factor, int64(l.Qty)
				}
				return errs.LotInsufficientStock("purchasing.return_exceeds_on_hand", short)
			}
			// Optional link to the order line the lot arrived on.
			var riID, poiID *string
			if id := strings.TrimSpace(l.PurchaseReceiptItemId); id != "" {
				var ri model.PurchaseReceiptItem
				if err := tx.Where("id = ?", id).First(&ri).Error; err != nil || ri.BatchID == nil || *ri.BatchID != lot.ID {
					return errLineNotFound("purchasing.receipt_item_not_found", "receipt_item", id)
				}
				riID, poiID = &ri.ID, &ri.PurchaseOrderItemID
			}
			value := lineValue(lot, l.Qty, unit.Factor)
			total += value
			if err := tx.Create(&model.PurchaseReturnItem{
				PurchaseReturnID:      ret.ID,
				PurchaseReceiptItemID: riID,
				PurchaseOrderItemID:   poiID,
				ProductID:             lot.ProductID,
				BatchID:               lot.ID,
				Qty:                   int32(base),
				UnitCostPrice:         lot.CostPrice,
				UnitName:              unit.Name,
				UnitFactor:            unit.Factor,
				Reason:                reason,
				Note:                  strings.TrimSpace(l.Note),
				Value:                 value,
			}).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}
		if err := tx.Model(&ret).Update("refund_amount", total).Error; err != nil {
			return err
		}
		return recordRTN(ctx, tx, ret.ID, history.RTNCreated, history.D{
			"return_no": returnNo, "lines": len(req.Msg.Lines), "value": total, "po_no": poNoOf(tx, common.Deref(poID)),
		})
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}
	out, err := p.fullProto(ctx, retID)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&purchasingifacev1.CreateSupplierReturnResponse{PurchaseReturn: out}), nil
}

// returnUnit resolves the unit a return / replacement qty is entered in: an
// active unit of the product, "" = its base unit.
func returnUnit(tx *gorm.DB, productID, unitID string) (*model.ProductUnit, error) {
	var u model.ProductUnit
	q := tx.Where("product_id = ? AND active = ?", productID, true)
	if strings.TrimSpace(unitID) == "" {
		q = q.Where("is_base = ?", true)
	} else {
		q = q.Where("id = ?", unitID)
	}
	if err := q.Limit(1).Find(&u).Error; err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	if u.ID == "" {
		if strings.TrimSpace(unitID) == "" {
			// A product without unit rows counts in its base unit.
			return &model.ProductUnit{ProductID: productID, Name: common.BaseUnitNameOf(tx, productID), Factor: 1, IsBase: true}, nil
		}
		return nil, errs.NotFound("purchasing.unit_not_found", "unit", unitID, "")
	}
	if u.Factor < 1 {
		u.Factor = 1
	}
	return &u, nil
}
