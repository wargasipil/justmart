package batch

import (
	"context"

	"connectrpc.com/connect"

	inventoryifacev1 "github.com/justmart/backend/gen/inventory_iface/v1"
	"github.com/justmart/backend/internal/service/common"
)

// attachHeld fills held_qty / held_return_nos: what a Disiapkan supplier
// return sets aside on each lot in warehouseID (card RT1). current_quantity
// stays the lot's stock; sellable = current_quantity - held_qty. One query
// per map for the page.
func (s *BatchService) attachHeld(ctx context.Context, warehouseID string, out []*inventoryifacev1.Batch) error {
	if len(out) == 0 {
		return nil
	}
	ids := make([]string, 0, len(out))
	for _, b := range out {
		ids = append(ids, b.Id)
	}
	db := s.db.WithContext(ctx)
	held, err := common.HeldByBatch(db, warehouseID, ids)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	if len(held) == 0 {
		return nil
	}
	nos, err := common.HeldReturnNos(db, warehouseID, ids)
	if err != nil {
		return connect.NewError(connect.CodeInternal, err)
	}
	for _, b := range out {
		b.HeldQty = held[b.Id]
		b.HeldReturnNos = nos[b.Id]
	}
	return nil
}
