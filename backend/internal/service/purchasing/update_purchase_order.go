package purchasing

import (
	"context"
	"strings"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	purchasingifacev1 "github.com/justmart/backend/gen/purchasing_iface/v1"
	"github.com/justmart/backend/internal/history"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (p *PurchaseOrders) UpdatePurchaseOrder(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.UpdatePurchaseOrderRequest],
) (*connect.Response[purchasingifacev1.UpdatePurchaseOrderResponse], error) {
	err := p.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		po, err := p.lockByID(tx, req.Msg.Id)
		if err != nil {
			return err
		}
		// DRAFT, or SENT with no receipt ever (see editable.go). Status and
		// sent_at are not touched below, so a SENT order stays SENT.
		if err := checkOrderEditable(tx, po); err != nil {
			return err
		}
		// Riwayat: the draft as it was, for "what changed".
		hBefore := headerOf(po)
		var itemsBefore []model.PurchaseOrderItem
		if err := tx.Where("purchase_order_id = ?", po.ID).Order("id").Find(&itemsBefore).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		updates := map[string]any{
			"note":        strings.TrimSpace(req.Msg.Note),
			"invoice_no":  strings.TrimSpace(req.Msg.InvoiceNo),
			"ppn_enabled": req.Msg.PpnEnabled,
		}
		if e, err := parseDateMaybe("invoice_date", req.Msg.InvoiceDate); err != nil {
			return err
		} else {
			updates["invoice_date"] = e
		}
		if e, err := parseDateMaybe("due_at", req.Msg.DueAt); err != nil {
			return err
		} else {
			updates["due_at"] = e
		}
		if err := tx.Model(po).Updates(updates).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}

		// Recompute totals: either with the new items (if provided) or with the
		// existing items reloaded from DB. Either way the PPN/discount inputs
		// from the request drive the math.
		var items []model.PurchaseOrderItem
		if len(req.Msg.Items) > 0 {
			if err := tx.Where("purchase_order_id = ?", po.ID).Delete(&model.PurchaseOrderItem{}).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
			for _, in := range req.Msg.Items {
				if in.OrderedQty <= 0 {
					return errQty()
				}
				if in.UnitCostPrice < 0 || in.PackCostPrice < 0 {
					return errCostNegative(in)
				}
				unit, err := resolvePurchaseUnit(tx, in.ProductId, in.ProductUnitId, false)
				if err != nil {
					return err
				}
				baseQty := in.OrderedQty * int32(unit.Factor) // ordered_qty stored in BASE units
				// Same pricing as CreatePurchaseOrder (lineGross): exact per pack
				// when pack_cost_price is sent, the legacy per-base math otherwise.
				cost, err := lineGross(in, unit.Factor)
				if err != nil {
					return err
				}
				net, discType, err := lineNetSubtotal(cost.Gross, in.OrderedQty, in.DiscountPerItem, in.DiscountType, in.DiscountValue)
				if err != nil {
					return err
				}
				it := model.PurchaseOrderItem{
					PurchaseOrderID: po.ID,
					ProductID:       in.ProductId,
					OrderedQty:      baseQty,
					UnitCostPrice:   cost.UnitCost, // GROSS per base unit (derived when PackCost > 0)
					PackCostPrice:   cost.PackCost, // GROSS per purchase unit, exact; 0 = legacy
					Subtotal:        net,           // NET (after per-line discount)
					DiscountType:    discType,
					DiscountValue:   in.DiscountValue,
					DiscountPerItem: in.DiscountPerItem,
					ProductUnitID:   &unit.ID,
					UnitName:        unit.Name,
					UnitFactor:      unit.Factor,
					// Same rule as CreatePurchaseOrder: the pabrik is what the buyer
					// read off the invoice, never a guess from the product's list.
					ManufacturerID: manufacturerRef(in.ManufacturerId),
				}
				items = append(items, it)
			}
			if err := tx.Create(&items).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		} else {
			if err := tx.Where("purchase_order_id = ?", po.ID).Find(&items).Error; err != nil {
				return connect.NewError(connect.CodeInternal, err)
			}
		}
		subtotal, discount, rate, ppn, total := computePOTotals(items, req.Msg.CartDiscount, req.Msg.PpnEnabled, req.Msg.PpnRate)
		if err := tx.Model(po).Updates(map[string]any{
			"subtotal":      subtotal,
			"cart_discount": discount,
			"ppn_rate":      rate,
			"ppn_amount":    ppn,
			"ordered_total": total,
		}).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if err := enqueuePOChanged(tx, po.ID); err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		var after model.PurchaseOrder
		if err := tx.Where("id = ?", po.ID).First(&after).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if diff := poEditDiff(tx, itemsBefore, items, hBefore, headerOf(&after)); diff != nil {
			return recordPO(ctx, tx, po.ID, history.POEdited, diff)
		}
		return nil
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
	return connect.NewResponse(&purchasingifacev1.UpdatePurchaseOrderResponse{Order: order}), nil
}
