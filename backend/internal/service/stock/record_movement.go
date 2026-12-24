package stock

import (
	"context"
	"fmt"

	errorifacev1 "github.com/justmart/backend/gen/error_iface/v1"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/auth"
	"github.com/justmart/backend/internal/errs"
	"github.com/justmart/backend/internal/model"
	"github.com/justmart/backend/internal/service/common"
)

func (s *StockService) RecordMovement(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.RecordMovementRequest],
) (*connect.Response[inventoryifacev1.RecordMovementResponse], error) {
	caller, err := auth.MustPrincipal(ctx)
	if err != nil {
		return nil, err
	}

	if req.Msg.BatchId == "" {
		return nil, errs.Required("movement.batch_required", "batch_id")
	}
	if req.Msg.Qty == 0 {
		return nil, errs.Invalid("movement.qty_zero", &errorifacev1.InvalidFieldErr{Field: "qty", Rule: "not_zero"})
	}

	// Restrict allowed types for this RPC. PURCHASE comes via CreateBatch;
	// SALE will come from POS in a later phase.
	var typeStr string
	switch req.Msg.Type {
	case inventoryifacev1.MovementType_MOVEMENT_TYPE_ADJUSTMENT:
		typeStr = "ADJUSTMENT"
	case inventoryifacev1.MovementType_MOVEMENT_TYPE_WRITE_OFF:
		typeStr = "WRITE_OFF"
	default:
		return nil, errs.Invalid("movement.type_invalid", &errorifacev1.InvalidFieldErr{
			Field: "type", Rule: "allowed", Allowed: []string{"ADJUSTMENT", "WRITE_OFF"}, Value: req.Msg.Type.String(),
		})
	}

	warehouseID, err := common.ResolveWarehouse(ctx, s.db, caller)
	if err != nil {
		return nil, err
	}

	mv := model.StockMovement{
		BatchID:     req.Msg.BatchId,
		Qty:         req.Msg.Qty,
		Type:        typeStr,
		Reason:      req.Msg.Reason,
		UserID:      caller.UserID,
		WarehouseID: warehouseID,
	}

	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// Lock the batch lot FOR UPDATE first so the post-insert negative guard is
		// reliable against a concurrent sale/transfer of the same lot.
		if err := common.LockBatchesByID(tx, []string{mv.BatchID}); err != nil {
			return err
		}
		if err := tx.Create(&mv).Error; err != nil {
			return fmt.Errorf("create movement: %w", err)
		}
		// Guard: refuse if this movement would drive the batch's stock in this
		// warehouse negative.
		// Free qty: goods set aside on a Disiapkan supplier return cannot be
		// written off or corrected away (card RT1).
		qty, err := common.FreeQtyInWarehouse(tx.WithContext(ctx), mv.BatchID, warehouseID)
		if err != nil {
			return err
		}
		if qty < 0 && mv.Qty < 0 {
			// The lot holds less in this warehouse than the correction takes
			// out: name the lot and what it holds (before this movement).
			return errs.LotInsufficientStock("movement.negative_stock",
				common.LotShort(tx, mv.BatchID, warehouseID, qty-int64(mv.Qty), -int64(mv.Qty)))
		}
		return nil
	})
	if err != nil {
		return nil, common.AsConnectErr(err)
	}

	out := movementToProto(&mv)
	if err := enrichMovements(ctx, s.db, []*inventoryifacev1.StockMovement{out}); err != nil {
		return nil, err
	}
	return connect.NewResponse(&inventoryifacev1.RecordMovementResponse{Movement: out}), nil
}
