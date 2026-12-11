package batch

import (
	"context"
	"fmt"
	"strings"
	"time"

	"connectrpc.com/connect"
	"gorm.io/gorm"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/events"
	"github.com/justmart/backend/internal/service/common"
)

func (s *BatchService) UpdateBatch(
	ctx context.Context,
	req *connect.Request[inventoryifacev1.UpdateBatchRequest],
) (*connect.Response[inventoryifacev1.UpdateBatchResponse], error) {
	batch, err := s.load(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}

	updates := map[string]any{
		"batch_number": strings.TrimSpace(req.Msg.BatchNumber),
		"cost_price":   req.Msg.CostPrice,
	}
	// The exact pack cost a receipt stamped is a fact about the OLD cost_price.
	// A corrected per-base cost leaves it describing a price the lot no longer
	// carries, so it is dropped and readers derive per-unit cost from the new
	// cost_price (the same 0/0 every manual lot has). Re-saving the same cost
	// keeps it.
	if req.Msg.CostPrice != batch.CostPrice {
		updates["cost_pack_price"] = int64(0)
		updates["cost_pack_factor"] = int64(0)
	}
	if req.Msg.SupplierId != "" {
		updates["supplier_id"] = req.Msg.SupplierId
	}
	if req.Msg.ExpiryDate != "" {
		expiry, err := time.Parse(common.DateLayout, req.Msg.ExpiryDate)
		if err != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, fmt.Errorf("expiry_date must be YYYY-MM-DD: %w", err))
		}
		updates["expiry_date"] = expiry
	}
	if req.Msg.ReceivedAt != "" {
		received, err := time.Parse(common.DateLayout, req.Msg.ReceivedAt)
		if err != nil {
			return nil, connect.NewError(connect.CodeInvalidArgument, fmt.Errorf("received_at must be YYYY-MM-DD: %w", err))
		}
		updates["received_at"] = received
	}

	costChanged := req.Msg.CostPrice != batch.CostPrice
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Model(batch).Updates(updates).Error; err != nil {
			return err
		}
		if !costChanged {
			return nil
		}
		// Every sale of this lot cost something else: the sale report recomputes them.
		_, err := events.Enqueue(tx, events.TopicBatchCostChanged, events.BatchCostChanged{BatchID: batch.ID})
		return err
	})
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}

	batch, err = s.load(ctx, req.Msg.Id)
	if err != nil {
		return nil, err
	}
	qty, err := common.BatchCurrentQty(ctx, s.db, batch.ID)
	if err != nil {
		return nil, connect.NewError(connect.CodeInternal, err)
	}
	return connect.NewResponse(&inventoryifacev1.UpdateBatchResponse{Batch: batchToProto(batch, qty)}), nil
}
