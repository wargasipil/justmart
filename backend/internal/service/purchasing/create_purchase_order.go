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

func (p *PurchaseOrders) CreatePurchaseOrder(
	ctx context.Context,
	req *connect.Request[purchasingifacev1.CreatePurchaseOrderRequest],
) (*connect.Response[purchasingifacev1.CreatePurchaseOrderResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}
	if req.Msg.SupplierId == "" {
		return nil, errs.Required("purchasing.supplier_required", "supplier_id")
	}
	if len(req.Msg.Items) == 0 {
		return nil, errs.Required("purchasing.items_required", "items")
	}

	warehouseID, err := common.ResolveWarehouse(ctx, p.db, caller)
	if err != nil {
		return nil, err
	}

	var po model.PurchaseOrder
	err = p.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		po = model.PurchaseOrder{
			SupplierID:  req.Msg.SupplierId,
			Status:      poStatusDraft,
			Note:        strings.TrimSpace(req.Msg.Note),
			InvoiceNo:   strings.TrimSpace(req.Msg.InvoiceNo),
			CreatedBy:   caller.UserID,
			WarehouseID: warehouseID,
			PpnEnabled:  req.Msg.PpnEnabled,
		}
		if e, err := parseDateMaybe("invoice_date", req.Msg.InvoiceDate); err != nil {
			return err
		} else if e != nil {
			po.InvoiceDate = e
		}
		if e, err := parseDateMaybe("due_at", req.Msg.DueAt); err != nil {
			return err
		} else if e != nil {
			po.DueAt = e
		}

		var items []model.PurchaseOrderItem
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
			cost, err := lineGross(in, unit.Factor)
			if err != nil {
				return err
			}
			net, discType, err := lineNetSubtotal(cost.Gross, in.OrderedQty, in.DiscountPerItem, in.DiscountType, in.DiscountValue)
			if err != nil {
				return err
			}
			it := model.PurchaseOrderItem{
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
				// Which pabrik this line is sourced from, when the buyer knows.
				// NOT defaulted from the product: a product may have several
				// approved makers, and guessing one here would put an unverified
				// name on the lot this line becomes at receive.
				ManufacturerID: manufacturerRef(in.ManufacturerId),
			}
			items = append(items, it)
		}
		subtotal, discount, rate, ppn, total := computePOTotals(items, req.Msg.CartDiscount, req.Msg.PpnEnabled, req.Msg.PpnRate)
		po.Subtotal = subtotal
		po.CartDiscount = discount
		po.PpnRate = rate
		po.PpnAmount = ppn
		po.OrderedTotal = total

		poNo, err := assignPONo(tx, time.Now())
		if err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		po.PoNo = &poNo

		if err := tx.Create(&po).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		for i := range items {
			items[i].PurchaseOrderID = po.ID
		}
		if err := tx.Create(&items).Error; err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		if err := enqueuePOChanged(tx, po.ID); err != nil {
			return connect.NewError(connect.CodeInternal, err)
		}
		// Riwayat: "PO dibuat (draf) · N barang · total", or "dari salinan PO-x".
		detail := history.D{"lines": len(items), "total": po.OrderedTotal}
		if from := poNoOf(tx, req.Msg.CopiedFromId); from != "" {
			detail["copied_from"] = from
			detail["copied_from_id"] = req.Msg.CopiedFromId
		}
		return recordPO(ctx, tx, po.ID, history.POCreated, detail)
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}

	full, err := p.loadFull(ctx, po.ID)
	if err != nil {
		return nil, err
	}
	order, err := p.orderToProto(ctx, full)
	if err != nil {
		return nil, err
	}
	return connect.NewResponse(&purchasingifacev1.CreatePurchaseOrderResponse{Order: order}), nil
}
