package batch

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (s *BatchService) CreateBatch(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.CreateBatchRequest],
) (*connect.Response[inventoryifacev1.CreateBatchResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}

	if req.Msg.ProductId == "" {
		return nil, errs.Required("batch.product_required", "product_id")
	}
	expirySource := common.ExpirySourceFromWire(int32(req.Msg.ExpirySource))
	expiry, ok := common.LotExpiry(req.Msg.ExpiryDate, expirySource)
	if !ok {
		return nil, errDate("batch.expiry_invalid", "expiry_date", req.Msg.ExpiryDate)
	}
	if expirySource == common.ExpirySourceNone {
		if err := s.assertMayHaveNoExpiry(ctx, s.db, req.Msg.ProductId); err != nil {
			return nil, err
		}
	} else if err := s.assertNotExpired(ctx, s.db, req.Msg.ProductId, expiry); err != nil {
		return nil, err
	}
	received := time.Now()
	if req.Msg.ReceivedAt != "" {
		var err error
		received, err = time.Parse(common.DateLayout, req.Msg.ReceivedAt)
		if err != nil {
			return nil, errDate("batch.received_at_invalid", "received_at", req.Msg.ReceivedAt)
		}
	}
	if req.Msg.InitialQuantity < 0 {
		return nil, errs.Min("batch.qty_negative", "initial_quantity", 0)
	}
	if req.Msg.CostPrice < 0 {
		return nil, errs.Min("batch.cost_negative", "cost_price", 0)
	}
	if req.Msg.PackCostPrice < 0 {
		return nil, errs.Min("batch.cost_negative", "pack_cost_price", 0)
	}
	cost, err := s.lotCost(ctx, req.Msg)
	if err != nil {
		return nil, err
	}

	batch := model.Batch{
		ProductID:      req.Msg.ProductId,
		BatchNumber:    strings.TrimSpace(req.Msg.BatchNumber),
		ExpiryDate:     expiry,
		ExpirySource:   expirySource,
		CostPrice:      cost.perBase,
		CostPackPrice:  cost.packPrice,
		CostPackFactor: cost.packFactor,
		ReceivedAt:     received,
	}
	if req.Msg.SupplierId != "" {
		sid := req.Msg.SupplierId
		batch.SupplierID = &sid
	}
	// Who MADE the lot. The manual path is the one place a person is holding
	// the box and can read the factory off it, so refusing to record it would
	// mint a lot that answers no recall while the answer was in front of them.
	//
	// Existence is checked but NOT activity: unlike a product's approved-source
	// list (which refuses an archived pabrik, since you cannot start sourcing
	// from a retired factory), a lot records what happened -- and hand-entered
	// stock may genuinely come from one. Same posture as CreateReceipt.
	if mid := strings.TrimSpace(req.Msg.ManufacturerId); mid != "" {
		var maker model.Manufacturer
		if e := s.db.WithContext(ctx).Where("id = ?", mid).First(&maker).Error; e != nil {
			if errors.Is(e, gorm.ErrRecordNotFound) {
				return nil, errs.NotFound("manufacturer.not_found", "manufacturer", mid, "")
			}
			return nil, connect.NewError(connect.CodeInternal, e)
		}
		batch.ManufacturerID = &mid
	}

	warehouseID, err := common.ResolveWarehouse(ctx, s.db, caller)
	if err != nil {
		return nil, err
	}

	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(&batch).Error; err != nil {
			return fmt.Errorf("create batch: %w", err)
		}
		if req.Msg.InitialQuantity > 0 {
			mv := model.StockMovement{
				BatchID:     batch.ID,
				Qty:         int32(req.Msg.InitialQuantity),
				Type:        "PURCHASE",
				Reason:      "initial stock",
				UserID:      caller.UserID,
				WarehouseID: warehouseID,
			}
			if err := tx.Create(&mv).Error; err != nil {
				return fmt.Errorf("create initial movement: %w", err)
			}
		}
		return nil
	})
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	qty := int64(req.Msg.InitialQuantity)
	return connect.NewResponse(&inventoryifacev1.CreateBatchResponse{Batch: batchToProto(&batch, qty)}), nil
}
